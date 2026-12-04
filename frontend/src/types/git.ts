import type {
  BffGitBranch,
  BffGitCommit,
  BffGitCommitDetails,
  BffGitCommitFile,
  BffGitDiff,
  BffGitFileStatus,
  BffGitFileStatusType,
  BffGitStatus,
} from '@opencode-manager/shared/api/bff'

/**
 * What git says about a project.
 *
 * These used to be this app's own copy of the server's shapes, written out
 * again by hand, and the copy had drifted: it said a diff's text could be
 * null, which the server has never sent, and it had no branch in it at all -
 * the branches door's shape lived in the projects' client, next to a door it
 * does not belong to.
 *
 * The layer's schemas are the contract now, so these are derived from them:
 * one shape, one definition, and a change to the contract is a change here.
 */
export type GitFileStatusType = BffGitFileStatusType
export type GitCommit = BffGitCommit
export type CommitFile = BffGitCommitFile
export type CommitDetails = BffGitCommitDetails
export type GitStatusResponse = BffGitStatus
export type FileDiffResponse = BffGitDiff
export type GitBranch = BffGitBranch

/**
 * One file git has something to say about.
 *
 * The two counted numbers are the one thing this adds to the layer's shape.
 * A file in a working tree's status does not count lines and a file in a
 * commit does, and the same row draws both - so the row's shape is the union
 * of the two, and the numbers are there only when they were counted.
 */
export type GitFileStatus = BffGitFileStatus & {
  additions?: number
  deletions?: number
}
