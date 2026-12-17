import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  ForbiddenException,
  Req,
  Res,
  ServiceUnavailableException,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { users, workspaces } from '@mailforge/db';
import type { Request, Response } from 'express';
import { and, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { InfraService } from '../common/infra.module';
import { sendIdentityLink } from '../common/identity-email';
import { createIdentityAuth, provisionVerifiedCredential } from '../common/identity-auth';
import { parseWithZod, WorkspaceId, WorkspaceUserId, WorkspaceMemberParam, type WorkspaceMember } from '../common/request.utils';

const InvitationSchema = z.object({
  email: z.string().trim().email().transform(email => email.toLowerCase()),
  role: z.enum(['executive']),
}).strict();
const AcceptInvitationSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  name: z.string().trim().min(2).max(120),
  password: z.string().min(14).max(128),
}).strict();

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

const LoginSchema = z.object({
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1),
});

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const derived = scryptSync(password, salt, 64);
  const stored = Buffer.from(keyHex, 'hex');
  return derived.length === stored.length && timingSafeEqual(derived, stored);
}

@Injectable()
export class AuthService {
  constructor(private readonly infra: InfraService) {}

  private identity?: ReturnType<typeof createIdentityAuth>;

  private get auth() {
    const secret = process.env.BETTER_AUTH_SECRET ?? process.env.JWT_SECRET;
    if (!secret || secret.length < 32 || secret === 'replace-with-strong-64-char-jwt-secret-in-production') {
      throw new ServiceUnavailableException('Configure a strong BETTER_AUTH_SECRET');
    }
    return this.identity ??= createIdentityAuth(this.infra.pool, secret, process.env.WEB_URL ?? 'http://localhost:5173');
  }

  private async activeMember(identityId: string) {
    const [member] = await this.infra.db.select().from(users).where(eq(users.authUserId, identityId));
    if (!member || member.disabledAt) throw new UnauthorizedException('Workspace membership required');
    if (!['admin', 'owner', 'executive'].includes(member.role)) throw new ForbiddenException('Membership role is unavailable');
    return { id: member.id, workspaceId: member.workspaceId, email: member.email, name: member.name, role: member.role };
  }

  async resolveMember(cookie: string) {
    const auth = await this.auth;
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    if (!session?.user.emailVerified) throw new UnauthorizedException('Sign in required');
    return this.activeMember(session.user.id);
  }

  async login(rawBody: unknown, origin?: string) {
    const dto = parseWithZod(LoginSchema, rawBody);
    const [candidate] = await this.infra.db.select({ id: users.authUserId }).from(users)
      .where(and(eq(users.email, dto.email), isNull(users.disabledAt)));
    if (!candidate?.id) throw new UnauthorizedException('Invalid email or password');
    const auth = await this.auth;
    const result = await auth.api.signInEmail({
      body: dto,
      headers: origin ? new Headers({ origin }) : undefined,
      asResponse: true,
    });
    if (!result.ok) throw new UnauthorizedException('Invalid email or password');
    const { user } = await result.json() as { user: { id: string } };
    return { member: await this.activeMember(user.id), cookies: result.headers.getSetCookie() };
  }

  async invite(workspaceId: string, actorId: string, rawBody: unknown) {
    const invitation = parseWithZod(InvitationSchema, rawBody);
    const [existing] = await this.infra.db.select({ id: users.id }).from(users).where(eq(users.email, invitation.email));
    if (existing) throw new ConflictException('Address cannot be invited');

    const token = randomBytes(32).toString('base64url');
    const digest = hashToken(token);
    await this.infra.pool.query(`
      INSERT INTO workspace_invitations (token_hash, workspace_id, email, role, created_by)
      VALUES ($1, $2, $3, $4, $5)
    `, [digest, workspaceId, invitation.email, invitation.role, actorId]);
    try {
      await sendIdentityLink({
        email: invitation.email,
        origin: process.env.WEB_URL ?? 'http://localhost:5173',
        purpose: 'invite',
        token,
      });
    } catch {
      await this.infra.pool.query('DELETE FROM workspace_invitations WHERE token_hash = $1', [digest]);
      throw new ServiceUnavailableException('Invitation delivery failed');
    }
    return { ok: true };
  }

  async acceptInvitation(rawBody: unknown) {
    const input = parseWithZod(AcceptInvitationSchema, rawBody);
    return this.infra.db.transaction(async tx => {
      const { rows: [invitation] } = await tx.execute<{ email: string; role: 'executive'; workspace_id: string }>(sql`
        UPDATE workspace_invitations SET accepted_at = now()
        WHERE token_hash = ${hashToken(input.token)} AND role = 'executive' AND accepted_at IS NULL AND expires_at > now()
        RETURNING email, role, workspace_id
      `);
      if (!invitation) throw new BadRequestException('Invitation is invalid or expired');
      const [member] = await tx.insert(users).values({
        email: invitation.email,
        name: input.name,
        workspaceId: invitation.workspace_id,
        role: invitation.role,
        passwordHash: '',
      }).onConflictDoNothing().returning();
      if (!member) throw new ConflictException('Address cannot be registered');
      await provisionVerifiedCredential(tx, member, input.password);
      return { email: member.email };
    });
  }

  async createExecutive(workspaceId: string, rawBody: unknown) {
    const { password, role, ...input } = parseWithZod(z.object({
      email: z.string().trim().max(254).email().toLowerCase(),
      name: z.string().trim().min(2).max(120),
      role: z.enum(['executive']).default('executive'),
      password: z.string().min(14).max(128).optional(),
    }).strict(), rawBody);
    const initialPassword = password ?? randomBytes(24).toString('base64url');
    return this.infra.db.transaction(async tx => {
      const [member] = await tx.insert(users).values({
        workspaceId, ...input, role, passwordHash: '',
      }).onConflictDoNothing().returning();
      if (!member) throw new ConflictException('Address is already registered');
      await provisionVerifiedCredential(tx, member, initialPassword);
      return { id: member.id, email: member.email, name: member.name, role: member.role, initialPassword };
    });
  }

  async resetExecutivePassword(workspaceId: string, id: string, rawBody: unknown) {
    const { password } = parseWithZod(z.object({ password: z.string().min(14).max(128).optional() }).strict(), rawBody ?? {});
    const initialPassword = password ?? randomBytes(24).toString('base64url');
    const { hashPassword } = await import('better-auth/crypto');
    const passwordHash = await hashPassword(initialPassword);
    return this.infra.db.transaction(async tx => {
      const [member] = await tx.select().from(users).where(and(
        eq(users.workspaceId, workspaceId), eq(users.id, id), inArray(users.role, ['executive']),
      )).for('update');
      if (!member?.authUserId) throw new NotFoundException('Member account not found');
      const result = await tx.execute(sql`
        UPDATE auth_accounts SET password = ${passwordHash}, "updatedAt" = now()
        WHERE "userId" = ${member.authUserId} AND "providerId" = 'credential'
        RETURNING id
      `);
      if (!result.rows.length) throw new NotFoundException('Member password is unavailable');
      await tx.execute(sql`DELETE FROM auth_sessions WHERE "userId" = ${member.authUserId}`);
      return { email: member.email, initialPassword };
    });
  }

  async hasExecutive(workspaceId: string, id: string) {
    const [row] = await this.infra.db.select({id: users.id}).from(users)
      .where(and(eq(users.workspaceId, workspaceId), eq(users.id, id), eq(users.role, 'executive')));
    return Boolean(row);
  }

  listMembers(workspaceId: string) {
    return this.infra.db.select({
      id: users.id, name: users.name, email: users.email, role: users.role, disabledAt: users.disabledAt,
    }).from(users).where(and(eq(users.workspaceId, workspaceId), inArray(users.role, ['admin', 'owner', 'executive']))).orderBy(users.name, users.id);
  }

  async setMemberDisabled(workspaceId: string, memberId: string, disabled: boolean) {
    return this.infra.db.transaction(async tx => {
      await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, workspaceId)).for('update');
      const scope = and(eq(users.workspaceId, workspaceId), eq(users.id, memberId));
      const [member] = await tx.select().from(users).where(scope).for('update');
      if (!member) throw new NotFoundException('Member not found');
      if (disabled && !member.disabledAt && ['owner', 'admin'].includes(member.role)) {
        const [remaining] = await tx.select({ id: users.id }).from(users).where(and(
          eq(users.workspaceId, workspaceId), ne(users.id, memberId), isNull(users.disabledAt),
          inArray(users.role, ['owner', 'admin']), isNotNull(users.authUserId),
        )).limit(1);
        if (!remaining) throw new ConflictException('The last active administrator cannot be disabled');
      }
      await tx.update(users).set({ disabledAt: disabled ? new Date() : null }).where(scope);
      if (disabled && member.authUserId) {
        await tx.execute(sql`DELETE FROM auth_sessions WHERE "userId" = ${member.authUserId}`);
      }
      return { id: memberId, disabled };
    });
  }

  async requestPasswordReset(rawBody: unknown) {
    const body = parseWithZod(z.object({ email: z.string().trim().email().toLowerCase() }).strict(), rawBody);
    const auth = await this.auth;
    await auth.api.requestPasswordReset({ body });
    return { ok: true };
  }

  async resetPassword(rawBody: unknown) {
    const body = parseWithZod(z.object({
      token: z.string().min(1).max(256),
      newPassword: z.string().min(14).max(128),
    }).strict(), rawBody);
    const auth = await this.auth;
    const reset = await auth.api.resetPassword({ body, asResponse: true });
    if (!reset.ok) throw new BadRequestException('Reset link is invalid or expired');
    return { ok: true };
  }

  async logout(cookie: string) {
    const auth = await this.auth;
    const result = await auth.api.signOut({ headers: new Headers({ cookie }), asResponse: true });
    return result.headers.getSetCookie();
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly service: AuthService) {}

  @Post('login')
  async login(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { member, cookies } = await this.service.login(body, request.get('origin'));
    response.setHeader('Set-Cookie', cookies);
    return member;
  }

  @Get('members')
  members(@WorkspaceId() workspaceId: string) {
    return this.service.listMembers(workspaceId);
  }

  @Post('members')
  createExecutive(@WorkspaceId() workspaceId: string, @Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.service.createExecutive(workspaceId, body);
  }

  @Post('members/:id/reset-password')
  resetExecutivePassword(@WorkspaceId() workspaceId: string, @Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    return this.service.resetExecutivePassword(workspaceId, parseWithZod(z.string().uuid(), id), body);
  }

  @Patch('members/:id')
  updateMember(@WorkspaceId() workspaceId: string, @Param('id') id: string, @Body() body: unknown) {
    const memberId = parseWithZod(z.string().uuid(), id);
    const { disabled } = parseWithZod(z.object({ disabled: z.boolean() }).strict(), body);
    return this.service.setMemberDisabled(workspaceId, memberId, disabled);
  }

  @Post('invitations')
  invite(@WorkspaceId() workspaceId: string, @WorkspaceUserId() actorId: string, @Body() body: unknown) {
    return this.service.invite(workspaceId, actorId, body);
  }

  @Post('accept-invitation')
  acceptInvitation(@Body() body: unknown) {
    return this.service.acceptInvitation(body);
  }

  @Post('request-password-reset')
  requestPasswordReset(@Body() body: unknown) {
    return this.service.requestPasswordReset(body);
  }

  @Post('reset-password')
  resetPassword(@Body() body: unknown) {
    return this.service.resetPassword(body);
  }

  @Post('logout')
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const cookies = await this.service.logout(request.headers.cookie ?? '');
    response.setHeader('Set-Cookie', cookies);
    return { ok: true };
  }

  @Get('me')
  me(@WorkspaceMemberParam() member: WorkspaceMember) {
    return { id: member.id, role: member.role };
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
