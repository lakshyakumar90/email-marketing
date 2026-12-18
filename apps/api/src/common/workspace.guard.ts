import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from '../modules/auth.module';

@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    const path = req.path.replace(/\/+$/, '');
    if (
      req.method === 'GET' && path === '/api/v1/health'
    ) return true;

    const origin = req.get('origin');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) &&
        origin && origin !== (process.env.WEB_URL ?? 'http://localhost:5173')) {
      throw new ForbiddenException('Untrusted origin');
    }
    if (req.method === 'POST' && path === '/api/v1/webhooks/ses/sns') return true;
    if (req.method === 'POST' && ['/api/v1/auth/login', '/api/v1/auth/accept-invitation', '/api/v1/auth/request-password-reset', '/api/v1/auth/reset-password'].includes(path)) return true;
    const cookie = req.headers.cookie;
    if (!cookie) throw new UnauthorizedException('Sign in required');
    const member = await this.auth.resolveMember(cookie);
    if (member.role === 'executive') {
      context.switchToHttp().getResponse().setHeader('Cache-Control', 'no-store');
      const common = (req.method === 'GET' && path === '/api/v1/auth/me') ||
        (req.method === 'POST' && path === '/api/v1/auth/logout');
      const prospects = (req.method==='GET' && path==='/api/v1/lists/counts') || (['GET', 'POST'].includes(req.method) && ['/api/v1/leads', '/api/v1/lists'].includes(path)) ||
        (req.method === 'POST' && path === '/api/v1/leads/verify') ||
        (req.method === 'PATCH' && /^\/api\/v1\/leads\/[0-9a-f-]{36}$/i.test(path)) ||
        (req.method === 'DELETE' && path === '/api/v1/leads/bulk') ||
        (['POST', 'DELETE'].includes(req.method) && /^\/api\/v1\/lists\/[0-9a-f-]{36}\/leads$/i.test(path)) ||
        (req.method === 'DELETE' && /^\/api\/v1\/lists\/[0-9a-f-]{36}$/i.test(path));
      const csv = (req.method === 'GET' && path === '/api/v1/leads/import/template') ||
        (req.method === 'GET' && /^\/api\/v1\/leads\/import\/csv\/[0-9a-f-]{36}(?:\/report)?$/i.test(path)) ||
        (req.method === 'POST' && ['/api/v1/leads/import/csv', '/api/v1/leads/import/csv/preview', '/api/v1/leads/import/csv/upload'].includes(path));
      const campaign = (req.method==='POST' && path==='/api/v1/campaigns/check-addresses') || (req.method === 'GET' && /^\/api\/v1\/campaigns\/[0-9a-f-]{36}\/(?:messages|recipients)$/i.test(path)) || (req.method==='POST' && /^\/api\/v1\/campaigns\/[0-9a-f-]{36}\/sequence$/i.test(path)) || (['GET', 'POST'].includes(req.method) && path === '/api/v1/campaigns') ||
        (req.method === 'GET' && ['/api/v1/campaigns/resources','/api/v1/campaigns/opened-unanswered'].includes(path)) ||
        (['GET', 'PATCH'].includes(req.method) && /^\/api\/v1\/campaigns\/[0-9a-f-]{36}$/i.test(path)) ||
        (req.method === 'PATCH' && /^\/api\/v1\/campaigns\/[0-9a-f-]{36}\/messages$/i.test(path)) ||
        (req.method === 'POST' && /^\/api\/v1\/campaigns\/[0-9a-f-]{36}\/(?:recipients|retry-failed|verify-recipients|launch|resume|pause|cancel|complete)$/i.test(path));
      const replies = req.method === 'GET' && ['/api/v1/unibox/replies', '/api/v1/unibox/lead-counts'].includes(path) ||
        req.method === 'PATCH' && /^\/api\/v1\/unibox\/replies\/[0-9a-f-]{36}$/i.test(path) ||
        req.method === 'POST' && /^\/api\/v1\/unibox\/replies\/[0-9a-f-]{36}\/(?:qualify|respond)$/i.test(path);
      if (!common && !prospects && !csv && !campaign && !replies) throw new ForbiddenException('Administrator access required');
    } else if (!['admin', 'owner'].includes(member.role)) {
      throw new ForbiddenException();
    }
    // A view filter never changes the authenticated identity or the audit actor.
    const requested = req.query?.viewUser;
    let selectedExecutiveId: string | undefined;
    if (member.role !== 'executive' && requested !== undefined) {
      if (typeof requested !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(requested)
          || !await this.auth.hasExecutive(member.workspaceId, requested)) {
        throw new ForbiddenException('Executive unavailable');
      }
      selectedExecutiveId = requested;
    }
    Object.assign(req, { workspaceUser: { ...member, selectedExecutiveId } });
    return true;
  }
}
