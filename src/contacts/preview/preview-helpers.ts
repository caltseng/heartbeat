import crypto from 'node:crypto';

export const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

export const scriptHash = (script: string) => `'sha256-${crypto.createHash('sha256').update(script).digest('base64')}'`;

export const sourceFamily = ({ source }: { source: string }): string =>
  source === 'email' ? 'gmail' : source === 'text-messages' ? 'messages' : source;
