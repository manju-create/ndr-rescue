import { Event } from '../models/index.js';

export const addEvent = (tenant, awb, type, detail = '', actor = 'system') =>
  Event.create({ tenant, awb, type, detail, actor });
