/** A file that says it is as large as asked, without holding all that in memory. */
export function fileOf(name: string, megabytes: number, type: string): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: Math.round(megabytes * 1024 * 1024) });
  return file;
}
