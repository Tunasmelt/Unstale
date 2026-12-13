/** Where the repo is read from. Paths are relative to the repo root, with `/`. */
export interface RepoSource {
  listFiles(): Promise<string[]>
  readFile(path: string): Promise<string>
  isIgnored(path: string): Promise<boolean>
}
