// Lets the tests import the app's files, which import each other without ".ts" (Vite adds it).
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(name, context, next) {
  if (!/^\\.\\.?\\//.test(name) || /\\.\\w+$/.test(name)) return next(name, context);
  return next(name + '.ts', context);
}`));
