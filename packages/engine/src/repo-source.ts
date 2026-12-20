/** Where the repo is read from. Paths are relative to the repo root, with `/`. */
export interface RepoSource {
  listFiles(): Promise<string[]>
  readFile(path: string): Promise<string>
  isIgnored(path: string): Promise<boolean>
  /** Local and remote branch names (remote ones as `remote/name`); undefined when unknown. */
  branches?(): Promise<Branches | undefined>
}

export interface Branches {
  local: string[]
  remote: string[]
  hasRemote: boolean
  shallow: boolean
}
