import { BadRequestException, UnauthorizedException, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { z, ZodTypeAny } from 'zod';

export type WorkspaceMember = { id: string; workspaceId: string; role: string; selectedExecutiveId?: string };

function getWorkspaceUser(ctx: ExecutionContext): WorkspaceMember {
  const { workspaceUser } = ctx.switchToHttp().getRequest<{ workspaceUser?: WorkspaceMember }>();
  if (!workspaceUser) throw new UnauthorizedException('Sign in required');
  return workspaceUser;
}

export const WorkspaceId = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  getWorkspaceUser(ctx).workspaceId,
);

export const WorkspaceMemberParam = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  getWorkspaceUser(ctx),
);

export const WorkspaceUserId = createParamDecorator((_data: unknown, ctx: ExecutionContext) =>
  getWorkspaceUser(ctx).id,
);

export function parseWithZod<T extends ZodTypeAny>(schema: T, input: unknown): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException({
      message: 'Validation failed',
      issues: parsed.error.flatten(),
    });
  }
  return parsed.data;
}
