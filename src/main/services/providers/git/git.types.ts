import type { GitRepository } from '@wallpaperx/contracts/git'

/** Where the git provider keeps the repositories it reads. The app keeps them in the `gitRepositories` setting. */
export interface RepositoryList {
  read(): readonly GitRepository[]
  write(repositories: GitRepository[]): void
}
