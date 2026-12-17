export * from './types';
export * from './factory';
export * from './adapters/smtp.adapter';
export * from './adapters/aws-ses.adapter';
export * from './adapters/gmail.adapter';
export * from './adapters/outlook.adapter';

export { simpleParser as parseInboundMime } from 'mailparser';
