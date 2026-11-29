import { z } from 'zod'

export const RepoStatusSchema = z.enum(['cloning', 'ready', 'error'])

export const RepoSchema = z.object({
  id: z.number(),
  name: z.string().optional(),
  /**
   * Where the project was cloned from.
   *
   * Not necessarily a URL: `git@github.com:owner/name.git` is how most people
   * write one, and a shape that insisted on a URL would have refused the
   * address of every project cloned over SSH. The clone is the thing that
   * knows whether an address is real.
   */
  repoUrl: z.string().optional(),
  localPath: z.string(),
  fullPath: z.string(),
  sourcePath: z.string().optional(),
  branch: z.string().optional(),
  defaultBranch: z.string(),
  cloneStatus: RepoStatusSchema,
  clonedAt: z.number(),
  lastPulled: z.number().optional(),
  lastAccessedAt: z.number().optional(),
  gitCredentialId: z.string().optional(),
  userId: z.string().nullable().optional(),
  isWorktree: z.boolean().optional(),
  isLocal: z.boolean().optional(),
  /**
   * Whether the checkout directory is actually on disk right now. cloneStatus
   * is a record of what happened during the clone, not a statement about the
   * present, and the two diverge the moment a directory goes missing.
   */
  directoryExists: z.boolean().optional(),
})

export const InternalRepoListResponseSchema = z.object({
  repos: z.array(RepoSchema),
})

/**
 * What a person has to say before a project can be made.
 *
 * It used to be said twice, in two words: the door said "Either repoUrl or
 * localPath is required" and the shape said "Either repoUrl or localPath must
 * be provided". Same fact, two sentences, and a client that had to show one
 * of them had to know which of the two it was holding.
 *
 * So the sentence lives here, once, and the shape says it as well - so that a
 * client that reads the refusal and a client that reads the shape are reading
 * the same thing.
 */
export const PROJECT_SOURCE_REQUIRED =
  'Name where the project comes from: a repository address or a local folder'

export const CreateRepoRequestSchema = z.object({
  /**
   * Where the project is cloned from.
   *
   * Not necessarily a URL: `git@github.com:owner/name.git` is how most people
   * write one, and a shape that insisted on a URL would have refused the
   * address before the clone was ever attempted. The clone itself is the thing
   * that knows whether an address is real.
   */
  repoUrl: z.string().optional(),
  localPath: z.string().optional(),
  branch: z.string().optional(),
  directoryName: z.string().optional(),
  useWorktree: z.boolean().optional(),
  skipSSHVerification: z.boolean().optional(),
  /** The branch a worktree is cut from. */
  baseBranch: z.string().optional(),
  /**
   * Which provider to clone through, when the person named one.
   *
   * The manager's own business - the layer passes it on without knowing what
   * a provider is, because the layer is supposed to say the same thing to
   * every backend.
   */
  provider: z.string().optional(),
}).refine(
  (data) => data.repoUrl || data.localPath,
  {
    message: PROJECT_SOURCE_REQUIRED,
    path: ["repoUrl"],
  }
)

export const DiscoverReposRequestSchema = z.object({
  rootPath: z.string().trim().min(1),
  maxDepth: z.number().int().min(0).max(8).optional(),
})

export const UpdateRepoRequestSchema = z.object({
  name: z.string().trim().max(100).nullable(),
})

export const DiscoverReposResponseSchema = z.object({
  repos: z.array(RepoSchema),
  discoveredCount: z.number().int().nonnegative(),
  existingCount: z.number().int().nonnegative(),
  errors: z.array(
    z.object({
      path: z.string(),
      error: z.string(),
    })
  ),
})

export const AssistantModeFileSchema = z.object({
  path: z.string(),
  exists: z.boolean(),
  created: z.boolean(),
})

export const AssistantModeStatusSchema = z.object({
  repoId: z.number(),
  directory: z.string(),
  relativePath: z.string().min(1),
  warnings: z.array(z.object({
    code: z.string(),
    path: z.string(),
    message: z.string(),
  })).optional(),
  files: z.object({
    agentsMd: AssistantModeFileSchema,
    opencodeJson: AssistantModeFileSchema,
  }),

  schedulesSkill: z.object({
    path: z.string(),
    created: z.boolean(),
  }).optional(),
  notificationsSkill: z.object({
    path: z.string(),
    created: z.boolean(),
  }).optional(),
  settingsSkill: z.object({
    path: z.string(),
    created: z.boolean(),
  }).optional(),
  repoManagementSkill: z.object({
    path: z.string(),
    created: z.boolean(),
  }).optional(),
  defaultAgent: z.object({
    name: z.literal('assistant'),
    path: z.string(),
    exists: z.boolean(),
    created: z.boolean(),
  }).optional(),
})

export const AssistantWorkspaceEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  isDirectory: z.boolean(),
  // True for entries the app writes and can rewrite on the next initialisation.
  isManaged: z.boolean(),
  sizeBytes: z.number().int().nonnegative(),
})

export const AssistantWorkspaceContentsSchema = z.object({
  directory: z.string(),
  entries: z.array(AssistantWorkspaceEntrySchema),
  totalSizeBytes: z.number().int().nonnegative(),
  // True when the measurement hit its budget, so totalSizeBytes is a floor.
  truncated: z.boolean(),
})

export const AssistantModeInitRequestSchema = z.object({
  overwriteAgentsMd: z.boolean().optional(),
  overwriteOpenCodeConfig: z.boolean().optional(),
})

export const MirrorTargetBranchRequestSchema = z.object({
  branch: z.string().trim().min(1),
})

export type MirrorTargetBranchRequest = z.infer<typeof MirrorTargetBranchRequestSchema>

const MirrorTargetPlanBaseSchema = z.object({
  fullPath: z.string().min(1),
  localPath: z.string().min(1),
  branch: z.string().min(1),
  currentBranch: z.string().min(1).nullable(),
})

export const MirrorTargetPlanResponseSchema = z.discriminatedUnion('kind', [
  MirrorTargetPlanBaseSchema.extend({ kind: z.literal('new'), repoId: z.literal(null) }),
  MirrorTargetPlanBaseSchema.extend({ kind: z.literal('in-place'), repoId: z.number().int().positive() }),
  MirrorTargetPlanBaseSchema.extend({ kind: z.literal('existing'), repoId: z.number().int().positive() }),
])

export type MirrorTargetPlanResponse = z.infer<typeof MirrorTargetPlanResponseSchema>

export const MirrorTargetEnsureResponseSchema = z.object({
  repoId: z.number().int().positive(),
  fullPath: z.string().min(1),
  localPath: z.string().min(1),
  branch: z.string().min(1),
  created: z.boolean(),
})

export type MirrorTargetEnsureResponse = z.infer<typeof MirrorTargetEnsureResponseSchema>
