// Lets the tests import the app's files, which import each other without ".ts" (or, in server/, as ".js").
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(name, context, next) {
  if (!/^\\.\\.?\\//.test(name) || !/[/]web[/](src|server)[/]/.test(context.parentURL) || name.endsWith('.json')) return next(name, context);
  return next(name.replace(/\\.js$/, '') + (/\\.(ts|mjs)$/.test(name) ? '' : '.ts'), context);
}`));
