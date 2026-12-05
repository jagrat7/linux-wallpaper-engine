/** Where the local provider keeps the folders it reads. The app keeps them in the `localFolders` setting. */
export interface FolderList {
  read(): string[]
  write(folders: string[]): void
}
