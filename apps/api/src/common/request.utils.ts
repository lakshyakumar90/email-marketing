import { BadRequestException, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { z, ZodTypeAny } from 'zod';

/**
 * Extracts active workspace ID from authenticated JWT/header context.
 */
export const WorkspaceId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
  const wsId = req.headers['x-workspace-id'] ?? process.env.DEFAULT_WORKSPACE_ID;
  if (!wsId) {
    throw new BadRequestException('Missing x-workspace-id header');
  }
  return wsId;
});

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
