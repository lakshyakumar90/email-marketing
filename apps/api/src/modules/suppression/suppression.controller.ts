import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import { WorkspaceId } from '../../common/request.utils';
import { SuppressionService } from './suppression.service';

@Controller('suppression')
export class SuppressionController {
  constructor(private readonly service: SuppressionService) {}

  @Get()
  list(@WorkspaceId() wsId: string) {
    return this.service.list(wsId);
  }

  @Post()
  add(@WorkspaceId() wsId: string, @Body() body: { pattern: string; reason?: string }) {
    return this.service.add(wsId, body.pattern, body.reason);
  }

  @Delete(':id')
  remove(@WorkspaceId() wsId: string, @Param('id') id: string) {
    return this.service.remove(wsId, id);
  }
}
