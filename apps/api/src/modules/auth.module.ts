import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { users, workspaces } from '@mailforge/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { InfraService } from '../common/infra.module';
import { parseWithZod } from '../common/request.utils';

const RegisterSchema = z.object({
  name: z.string().min(2).max(120),
  workspaceName: z.string().min(2).max(120),
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  password: z.string().min(8).max(128),
});

const LoginSchema = z.object({
  email: z.string().email().transform((v) => v.trim().toLowerCase()),
  password: z.string().min(1),
});

export interface JwtPayload {
  sub: string;
  wid: string;
  email: string;
  role: string;
  exp: number;
}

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

export function signJwt(payload: Omit<JwtPayload, 'exp'>, secret: string, ttlSeconds = 86_400 * 7): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const fullPayload: JwtPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = Buffer.from(JSON.stringify(fullPayload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(token: string, secret: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as JwtPayload;
    if (parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

@Injectable()
export class AuthService {
  private readonly jwtSecret = process.env.JWT_SECRET ?? 'mailforge-dev-jwt-secret-change-me';

  constructor(private readonly infra: InfraService) {}

  async register(rawBody: unknown) {
    const dto = parseWithZod(RegisterSchema, rawBody);
    const [existing] = await this.infra.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, dto.email));
    if (existing) throw new ConflictException('Email is already registered');

    const slug = `${dto.workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomBytes(3).toString('hex')}`;
    const [ws] = await this.infra.db
      .insert(workspaces)
      .values({ name: dto.workspaceName, slug })
      .returning();

    const [user] = await this.infra.db
      .insert(users)
      .values({
        workspaceId: ws.id,
        email: dto.email,
        name: dto.name,
        passwordHash: hashPassword(dto.password),
        role: 'owner',
      })
      .returning({
        id: users.id,
        workspaceId: users.workspaceId,
        email: users.email,
        name: users.name,
        role: users.role,
      });

    const token = signJwt(
      { sub: user.id, wid: user.workspaceId, email: user.email, role: user.role },
      this.jwtSecret,
    );
    return { token, user, workspace: ws };
  }

  async login(rawBody: unknown) {
    const dto = parseWithZod(LoginSchema, rawBody);
    const [user] = await this.infra.db.select().from(users).where(eq(users.email, dto.email));
    if (!user || !verifyPassword(dto.password, user.passwordHash)) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const token = signJwt(
      { sub: user.id, wid: user.workspaceId, email: user.email, role: user.role },
      this.jwtSecret,
    );
    return {
      token,
      user: {
        id: user.id,
        workspaceId: user.workspaceId,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  verifyAuthHeader(authHeader?: string): JwtPayload {
    if (!authHeader?.startsWith('Bearer ')) {
      throw new BadRequestException('Missing Bearer token');
    }
    const payload = verifyJwt(authHeader.slice(7), this.jwtSecret);
    if (!payload) throw new UnauthorizedException('Invalid or expired token');
    return payload;
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly service: AuthService) {}

  @Post('register')
  register(@Body() body: unknown) {
    return this.service.register(body);
  }

  @Post('login')
  login(@Body() body: unknown) {
    return this.service.login(body);
  }

  @Get('me')
  me(@Req() req: { headers: Record<string, string | undefined> }) {
    return this.service.verifyAuthHeader(req.headers.authorization);
  }
}

@Module({
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
