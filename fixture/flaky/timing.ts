export function upload(name: string, delayMs: number): Promise<string> {
  return new Promise((resolve) => setTimeout(() => resolve(name), delayMs));
}
