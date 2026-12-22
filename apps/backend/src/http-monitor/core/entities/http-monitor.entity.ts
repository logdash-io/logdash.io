import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { HydratedDocument, Types } from 'mongoose';
import { HttpMonitorMode } from '../enums/http-monitor-mode.enum';

@Schema({ collection: 'httpMonitors', timestamps: true })
export class HttpMonitorEntity {
  _id: Types.ObjectId;

  @Prop({ required: true })
  clusterId: string;

  @Prop({ required: false })
  projectId?: string;

  @Prop({ required: true })
  name: string;

  @Prop({ required: false })
  url?: string;

  @Prop({ required: true })
  notificationChannelsIds: string[];

  @Prop({ required: true, enum: HttpMonitorMode, default: HttpMonitorMode.Pull })
  mode: HttpMonitorMode;

  @Prop({ required: true, default: false })
  claimed: boolean;

  @Prop({ required: true, default: () => randomBytes(9).toString('base64url') })
  badgeKey: string;

  @Prop({ required: false })
  pushKey?: string;

  createdAt: Date;
  updatedAt: Date;
}

export type HttpMonitorDocument = HydratedDocument<HttpMonitorEntity>;

export const HttpMonitorSchema = SchemaFactory.createForClass(HttpMonitorEntity);

HttpMonitorSchema.index({ claimed: 1, createdAt: -1 });
HttpMonitorSchema.index({ clusterId: 1 });
HttpMonitorSchema.index(
  { pushKey: 1 },
  { unique: true, partialFilterExpression: { pushKey: { $exists: true } } },
);
