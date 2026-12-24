import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const text = (file) => readFile(file, 'utf8').then((content) => content.trim(), () => null)
const isFolder = (file) => stat(file).then((info) => info.isDirectory(), () => false)

// → the git folder that serves `folder` or one of its parents, with the checkout root, or null.
async function gitFolderOf(folder) {
  for (let root = path.resolve(folder); ; root = path.dirname(root)) {
    const entry = path.join(root, '.git')
    if (await isFolder(entry)) return { root, git: entry, common: entry }
    const link = (await text(entry)) ?? ''
    if (link.startsWith('gitdir: ')) {
      const git = path.resolve(root, link.slice('gitdir: '.length))
      const common = await text(path.join(git, 'commondir'))
      return { root, git, common: common ? path.resolve(git, common) : git }
    }
    if (path.dirname(root) === root) return null
  }
}

// → { project, branch }. A worktree is named after its main checkout, so all worktrees of a repo read the same.
export async function placeOf(folder) {
  const found = await gitFolderOf(folder)
  if (!found) return { project: path.basename(path.resolve(folder)) || folder, branch: null }
  const isMainGit = path.basename(found.common) === '.git'
  const project = path.basename(isMainGit ? path.dirname(found.common) : found.root)
  const headText = (await text(path.join(found.git, 'HEAD'))) ?? ''
  const branch = headText.startsWith('ref: refs/heads/') ? headText.slice('ref: refs/heads/'.length) : null
  return { project, branch }
}
