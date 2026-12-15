/* Test only: points the 'obsidian' and 'electron' imports at local stubs. */
const stubs = {
  obsidian: new URL('./obsidian-stub.mjs', import.meta.url).href,
  electron: new URL('./electron-stub.mjs', import.meta.url).href,
};
export async function resolve(spec, ctx, next) {
  if (stubs[spec]) return { url: stubs[spec], shortCircuit: true };
  return next(spec, ctx);
}
