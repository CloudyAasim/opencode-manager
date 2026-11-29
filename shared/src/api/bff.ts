import { z } from 'zod'
import { ChunkedFileInfoSchema, FileInfoSchema } from '../schemas/files'
import { BrowseDirectoryResponseSchema } from '../schemas/filesystem'
import { DiscoverReposResponseSchema, RepoSchema } from '../schemas/repo'
import { SkillScopeSchema } from '../schemas/skills'
import {
  AgentConfigurationSchema,
  AgentDefaultsSchema,
  CommandSchema,
  ConversationStatusSchema,
  McpServerConfigSchema,
  McpServerSchema,
  ProviderAuthMethodsSchema,
  ProviderCredentialListSchema,
  ProviderOAuthAuthorizationSchema,
  ProviderSchema,
  SessionSchema,
  WorkingModeSchema,
} from './v1'

/**
 * The shape the web client talks to.
 *
 * The web client is not a native client and it is not the versioned API's
 * audience either. It wants the list of a person's conversations across every
 * working directory they are allowed to work in, in one answer - so the
 * versioned API's "one agent, one directory, one page" is the wrong unit for
 * it, and a thin layer of its own is the right one.
 *
 * The sessions in here are the versioned API's sessions, because there is one
 * truth about what a session is. What this file adds is the part that is
 * genuinely this layer's own: several directories at once, and a cursor for
 * each of them.
 */

export const BffSessionListResponseSchema = z.object({
  sessions: z.array(SessionSchema),
  /**
   * Where the next page of each directory starts.
   *
   * A directory that has no entry has no more pages: the agent said so, and
   * saying it again would be a lie that costs a round trip.
   */
  cursors: z.record(z.string(), z.string()),
})
export type BffSessionListResponse = z.infer<typeof BffSessionListResponseSchema>

/**
 * How busy every conversation is, across the named directories.
 *
 * The statuses themselves are the versioned API's - there is one truth about
 * how busy a conversation is, and the event stream says it in the same words.
 * What this layer adds is that they come for every directory at once: the
 * client used to ask the agent about each directory separately and merge the
 * answers itself.
 */
export const BffConversationStatusResponseSchema = z.object({
  statuses: z.record(z.string(), ConversationStatusSchema),
})
export type BffConversationStatusResponse = z.infer<typeof BffConversationStatusResponseSchema>

/**
 * The commands the agent knows.
 *
 * The commands themselves are the versioned API's - there is one truth about
 * what a command is - so a client that draws a command palette is drawing the
 * same palette whichever agent is behind it.
 */
export const BffCommandListResponseSchema = z.object({
  commands: z.array(CommandSchema),
})
export type BffCommandListResponse = z.infer<typeof BffCommandListResponseSchema>

/**
 * The ways of working a conversation can be had in.
 *
 * The ways themselves are the versioned API's. What this layer adds is that
 * they come for every working directory at once, the same way the conversation
 * list does.
 */
export const BffWorkingModeListResponseSchema = z.object({
  workingModes: z.array(WorkingModeSchema),
})
export type BffWorkingModeListResponse = z.infer<typeof BffWorkingModeListResponseSchema>

/**
 * What the agent does by default.
 *
 * The defaults are the versioned API's, and they are the only two the client
 * ever reads - the rest of an agent's configuration stays the agent's.
 */
export const BffAgentDefaultsResponseSchema = z.object({
  defaults: AgentDefaultsSchema,
})
export type BffAgentDefaultsResponse = z.infer<typeof BffAgentDefaultsResponseSchema>

/**
 * The models that may be picked.
 *
 * The providers and the models are the versioned API's - there is one truth
 * about what a model is. What this layer adds is that the agent's catalogue
 * is asked once, in one dialect, instead of every place that draws a picker
 * reading the agent's own words and translating them in the browser.
 */
export const BffProviderListResponseSchema = z.object({
  providers: z.array(ProviderSchema),
  /**
   * The model each provider starts on, when it has one.
   *
   * A provider without a default model is not an error: it has models, and
   * the person picks one.
   */
  default: z.record(z.string(), z.string()),
})
export type BffProviderListResponse = z.infer<typeof BffProviderListResponseSchema>

/**
 * The files that match a word.
 *
 * The paths are the agent's own - it knows the working directory they are in
 * - and the layer does not shorten them, because a path that is not the whole
 * path is not a path.
 */
export const BffFileSearchResponseSchema = z.object({
  files: z.array(z.string()),
})
export type BffFileSearchResponse = z.infer<typeof BffFileSearchResponseSchema>

/**
 * A file, or the listing of a folder.
 *
 * The client asked for one path and gets one thing back: the file it named,
 * or what is inside it if it is a folder. Which of the two it is, the answer
 * says - `isDirectory` - so the client does not have to guess by looking at
 * whether there are children.
 */
export const BffFileResponseSchema = z.object({
  file: FileInfoSchema,
})
export type BffFileResponse = z.infer<typeof BffFileResponseSchema>

/**
 * A part of a file.
 *
 * The whole of a large file is a thing the client does not need at once, so
 * the file is asked for in lines: this is the part it asked for, and
 * `hasMore` says whether there is another part after it.
 */
export const BffFileRangeResponseSchema = z.object({
  chunk: ChunkedFileInfoSchema,
})
export type BffFileRangeResponse = z.infer<typeof BffFileRangeResponseSchema>

/**
 * A folder, and what is in it.
 *
 * The picker asks for the folders a person may open, and it gets the folder
 * under the name of what it is.
 */
export const BffBrowseResponseSchema = z.object({
  browse: BrowseDirectoryResponseSchema,
})
export type BffBrowseResponse = z.infer<typeof BffBrowseResponseSchema>

/**
 * The paths a folder's archive leaves out.
 *
 * The client asks before it makes an archive, because a person who is told
 * what will be left out can say no.
 */
export const BffIgnoredPathsResponseSchema = z.object({
  ignoredPaths: z.array(z.string()),
})
export type BffIgnoredPathsResponse = z.infer<typeof BffIgnoredPathsResponseSchema>

/**
 * A file that has been put there.
 */
export const BffFileUploadResponseSchema = z.object({
  file: z.object({
    name: z.string(),
    path: z.string(),
    size: z.number(),
  }),
})
export type BffFileUploadResponse = z.infer<typeof BffFileUploadResponseSchema>

/**
 * A file that has been written.
 */
export const BffFileWriteResponseSchema = z.object({
  file: FileInfoSchema,
})
export type BffFileWriteResponse = z.infer<typeof BffFileWriteResponseSchema>

/**
 * A file that is no longer there.
 *
 * It says so plainly: the file is gone, and the client can stop asking about
 * it. The file that was there is not named, because the client named it when
 * it asked for it to be removed.
 */
export const BffFileDeleteResponseSchema = z.object({
  deleted: z.literal(true),
})
export type BffFileDeleteResponse = z.infer<typeof BffFileDeleteResponseSchema>

/**
 * Lines that have been changed.
 *
 * `totalLines` is the file's new length, so a client that is holding an
 * older number of lines knows it is holding an old answer.
 */
export const BffFilePatchResponseSchema = z.object({
  patched: z.object({
    success: z.boolean(),
    totalLines: z.number(),
  }),
})
export type BffFilePatchResponse = z.infer<typeof BffFilePatchResponseSchema>

/**
 * A file that has been moved, or copied.
 *
 * The file it became is named, so the client can go and look at that one.
 */
export const BffFileMoveResponseSchema = z.object({
  file: FileInfoSchema,
})
export type BffFileMoveResponse = z.infer<typeof BffFileMoveResponseSchema>

/**
 * The tool servers the agent knows.
 *
 * The servers themselves are the versioned API's - there is one truth about
 * what a tool server is. What this layer adds is that they come for a working
 * directory in one answer, and that what comes back is the server rather than
 * the document the server was written down in.
 *
 * That last part is the whole point: the document holds the credentials of
 * every model provider on the host, and a client that asked for the document
 * asked for those too.
 */
export const BffMcpServerListResponseSchema = z.object({
  servers: z.array(McpServerSchema),
})
export type BffMcpServerListResponse = z.infer<typeof BffMcpServerListResponseSchema>

/**
 * Something the agent has taken on.
 *
 * A change that has been accepted is not a change that has happened: the
 * agent is asked afterwards, and the answer is the one that counts.
 */
export const BffAcceptedResponseSchema = z.object({
  accepted: z.literal(true),
})
export type BffAcceptedResponse = z.infer<typeof BffAcceptedResponseSchema>

/**
 * Adding a tool server.
 *
 * The configuration is the versioned API's - the agent is handed it in its
 * own words - so the client never has to know how the agent spells it.
 */
export const BffAddMcpServerRequestSchema = z.object({
  name: z.string().min(1),
  config: McpServerConfigSchema,
})
export type BffAddMcpServerRequest = z.infer<typeof BffAddMcpServerRequestSchema>

/**
 * How each provider may be logged in.
 *
 * The ways themselves are the versioned API's - there is one truth about what
 * a way of logging in is. What this layer adds is the name: the client asks
 * this layer for the ways, and it does not have to know which agent is behind
 * them or what the agent calls them.
 */
export const BffProviderAuthMethodsResponseSchema = z.object({
  methods: ProviderAuthMethodsSchema,
})
export type BffProviderAuthMethodsResponse = z.infer<typeof BffProviderAuthMethodsResponseSchema>

/**
 * An authorization that has been started.
 *
 * The authorization is the versioned API's: where to go, and what to do there.
 */
export const BffProviderOAuthAuthorizationResponseSchema = z.object({
  authorization: ProviderOAuthAuthorizationSchema,
})
export type BffProviderOAuthAuthorizationResponse = z.infer<
  typeof BffProviderOAuthAuthorizationResponseSchema
>

/**
 * The providers that have credentials.
 *
 * It is a list of names, not of providers: a provider with no credentials is
 * a name, not a way to work.
 */
export const BffProviderCredentialListResponseSchema = z.object({
  credentials: ProviderCredentialListSchema,
})
export type BffProviderCredentialListResponse = z.infer<
  typeof BffProviderCredentialListResponseSchema
>

/**
 * A thing wrong with the configuration.
 */
export const BffConfigurationValidationIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
})
export type BffConfigurationValidationIssue = z.infer<
  typeof BffConfigurationValidationIssueSchema
>

/**
 * One file the configuration is written down in.
 *
 * Which files those are is the agent's business, so the layer says "a source"
 * and not a file name: a client that has to learn the file names of every
 * agent has to learn them again for each one.
 */
export const BffConfigurationSourceSchema = z.object({
  name: z.string(),
  path: z.string(),
  /**
   * The file as it is written down, with every credential behind a word.
   */
  rawContent: z.string(),
  /**
   * The same file, read as a document, with every credential behind a word.
   */
  content: z.record(z.string(), z.unknown()),
  isValid: z.boolean(),
  validationIssues: z.array(BffConfigurationValidationIssueSchema).optional(),
  updatedAt: z.number(),
})
export type BffConfigurationSource = z.infer<typeof BffConfigurationSourceSchema>

/**
 * The configuration, as this layer says it.
 *
 * This is the agent's own face - the last of it - and it is the one document
 * that holds the credentials of every model provider on the host. So it
 * travels with holes in it: every credential is the word that stands for one,
 * and the path it was at is kept, because the server puts its own value back
 * where its own value was.
 *
 * The revision is the revision of the document on disk, not of the masked one:
 * a client that sends it back is saying "this is what I read", and the
 * server has to be able to tell whether what is on disk is still that.
 */
export const BffConfigurationDocumentSchema = z.object({
  path: z.string(),
  content: z.record(z.string(), z.unknown()),
  rawContent: z.string(),
  isValid: z.boolean(),
  validationIssues: z.array(BffConfigurationValidationIssueSchema).optional(),
  updatedAt: z.number(),
  sources: z.array(BffConfigurationSourceSchema),
  revision: z.string(),
})
export type BffConfigurationDocument = z.infer<typeof BffConfigurationDocumentSchema>

export const BffConfigurationResponseSchema = z.object({
  configuration: BffConfigurationDocumentSchema,
})
export type BffConfigurationResponse = z.infer<typeof BffConfigurationResponseSchema>

/**
 * The configuration after a change.
 *
 * `restartRequired` says that the agent is not running the configuration that
 * was just written down - the change is on disk, and the agent has not read
 * it again yet.
 *
 * `overriddenCredentials` names the places where the client tried to change a
 * credential - by writing a value of its own, or by removing the line - and the
 * server's own value went back there instead. They are named so that the
 * person can be told: an edit that quietly does not happen is worse than one
 * that is refused, because the person believes they changed something and they
 * did not.
 */
export const BffConfigurationSaveResponseSchema = z.object({
  configuration: BffConfigurationDocumentSchema,
  restartRequired: z.boolean().optional(),
  overriddenCredentials: z.array(z.string()).optional(),
})
export type BffConfigurationSaveResponse = z.infer<
  typeof BffConfigurationSaveResponseSchema
>

/**
 * The configuration the agent is actually running with.
 *
 * It is the agent's own answer, so it is the agent's own shape - and it
 * holds the credentials too, so it travels masked like the rest.
 */
export const BffEffectiveConfigurationResponseSchema = z.object({
  configuration: AgentConfigurationSchema,
})
export type BffEffectiveConfigurationResponse = z.infer<
  typeof BffEffectiveConfigurationResponseSchema
>

/**
 * A change to the configuration.
 *
 * The content is either the whole document as a document, or the text of one
 * source file as it is written down. The text is what a person edits, and
 * editing it keeps the comments and the formatting - which is why the server
 * edits the text in place rather than re-serialising it.
 */
export const BffConfigurationUpdateRequestSchema = z.object({
  content: z.union([z.record(z.string(), z.unknown()), z.string()]),
  source: z.string().optional(),
  expectedRevision: z.string().optional(),
})
export type BffConfigurationUpdateRequest = z.infer<
  typeof BffConfigurationUpdateRequestSchema
>

/**
 * The kind of file that lives in the configuration directory.
 *
 * The commands and the agents that an agent reads are written down as
 * markdown files next to the configuration, not inside it - so they are a
 * family of their own, with a listing, a file, a rewrite, a removal and an
 * upload.
 *
 * The kind is part of what the client names, because the files of one kind
 * are not the files of another: the commands live under `commands` and the
 * agents under `agents`, and a client that mixed the two up would be
 * writing the wrong file.
 */
export const DirectoryFileKindSchema = z.enum(['agents', 'commands'])
export type DirectoryFileKind = z.infer<typeof DirectoryFileKindSchema>

/**
 * One of those files, as the layer names it.
 *
 * `relativePath` is the path inside the kind's own directory, which is where
 * the file lives: `git/commit.md` is a command that sits in a folder called
 * `git`, and the name is the file's own name without the `.md`.
 */
export const BffDirectoryFileSchema = z.object({
  kind: DirectoryFileKindSchema,
  name: z.string(),
  relativePath: z.string(),
})
export type BffDirectoryFile = z.infer<typeof BffDirectoryFileSchema>

/**
 * The files of one kind.
 *
 * It comes back under the name of what it is, like everything else in this
 * layer: a listing that is a bare array is a shape the client has to learn
 * twice - once here and once wherever else a list of things comes back.
 */
export const BffDirectoryFileListResponseSchema = z.object({
  files: z.array(BffDirectoryFileSchema),
})
export type BffDirectoryFileListResponse = z.infer<
  typeof BffDirectoryFileListResponseSchema
>

/**
 * One of those files, with what is written in it.
 */
export const BffDirectoryFileResponseSchema = z.object({
  file: BffDirectoryFileSchema.extend({ content: z.string() }),
})
export type BffDirectoryFileResponse = z.infer<
  typeof BffDirectoryFileResponseSchema
>

/**
 * A file that has been written.
 *
 * `restartRequired` says that the agent is not running the file that was
 * just written down: it is on disk, and the agent has not read it again yet.
 */
export const BffDirectoryFileSaveResponseSchema = z.object({
  file: BffDirectoryFileSchema,
  restartRequired: z.boolean(),
})
export type BffDirectoryFileSaveResponse = z.infer<
  typeof BffDirectoryFileSaveResponseSchema
>

/**
 * A file that is no longer there.
 *
 * It says so plainly, and it does not name the file: the client named it
 * when it asked for it to be removed.
 */
export const BffDirectoryFileDeleteResponseSchema = z.object({
  deleted: z.literal(true),
  restartRequired: z.boolean(),
})
export type BffDirectoryFileDeleteResponse = z.infer<
  typeof BffDirectoryFileDeleteResponseSchema
>

/**
 * Files that have been put there.
 *
 * The names are the ones they were written under, because a person who
 * uploaded a folder wants to know what landed - and which file did not.
 */
export const BffDirectoryFileInstallResponseSchema = z.object({
  installed: z.object({
    kind: DirectoryFileKindSchema,
    filesInstalled: z.array(z.string()),
  }),
  restartRequired: z.boolean(),
})
export type BffDirectoryFileInstallResponse = z.infer<
  typeof BffDirectoryFileInstallResponseSchema
>

/**
 * The skills an agent can be given.
 *
 * A skill is a folder of instructions the agent reads when the work calls for
 * it. The browser used to ask the manager for them itself, in the manager's
 * own shape: a bare array for the listing, and a flat `{"error": "..."}` for
 * everything that went wrong - so the browser knew two ways of hearing "no"
 * about the same kind of thing, and had to learn both.
 *
 * The scope is part of what the client names, because a skill of the whole
 * host and a skill of one project are not the same skill: they live in
 * different places, and only the second one names a repository.
 */
export type SkillScope = z.infer<typeof SkillScopeSchema>

/**
 * One skill, as the layer names it.
 *
 * `location` is where the skill sits on this host, and it is the manager's
 * fact rather than the layer's: it is useful to a person who wants to go and
 * look, and it says nothing about how any backend stores a skill.
 */
export const BffSkillSchema = z.object({
  name: z.string(),
  description: z.string(),
  body: z.string(),
  scope: SkillScopeSchema,
  location: z.string(),
  repoId: z.number().optional(),
  repoName: z.string().optional(),
})
export type BffSkill = z.infer<typeof BffSkillSchema>

/**
 * The skills, as a list.
 *
 * It comes back under the name of what it is, like everything else in this
 * layer: a listing that is a bare array is a shape the client has to learn
 * twice - once here and once wherever else a list of things comes back.
 */
export const BffSkillListResponseSchema = z.object({
  skills: z.array(BffSkillSchema),
})
export type BffSkillListResponse = z.infer<typeof BffSkillListResponseSchema>

/**
 * One skill.
 */
export const BffSkillResponseSchema = z.object({
  skill: BffSkillSchema,
})
export type BffSkillResponse = z.infer<typeof BffSkillResponseSchema>

/**
 * A skill that has been written.
 *
 * `restartRequired` says that the agent is not running the skill that was
 * just written down: it is on disk, and the agent has not read it again yet.
 */
export const BffSkillSaveResponseSchema = z.object({
  skill: BffSkillSchema,
  restartRequired: z.boolean(),
})
export type BffSkillSaveResponse = z.infer<typeof BffSkillSaveResponseSchema>

/**
 * A skill that is no longer there.
 *
 * It says so plainly, and it does not name the skill: the client named it
 * when it asked for it to be removed.
 */
export const BffSkillDeleteResponseSchema = z.object({
  deleted: z.literal(true),
  restartRequired: z.boolean(),
})
export type BffSkillDeleteResponse = z.infer<typeof BffSkillDeleteResponseSchema>

/**
 * Skills that have been put there.
 *
 * The names in the answer are the ones they were written under, because a
 * person who installed a skill wants to know what arrived - and which file did
 * not.
 */
export const BffSkillInstallResponseSchema = z.object({
  installed: z.object({
    skill: BffSkillSchema,
    overwritten: z.boolean(),
    sourceType: z.enum(['github', 'upload']),
    filesInstalled: z.array(z.string()),
  }),
  restartRequired: z.boolean(),
})
export type BffSkillInstallResponse = z.infer<typeof BffSkillInstallResponseSchema>

/**
 * One project, as the layer names it.
 *
 * `currentBranch` is what the branch is right now, not what it was when the
 * project was added - the two come apart the moment somebody checks out
 * something else, and a project that says "main" while the working copy is on
 * a feature branch is a project the app will send the wrong work to.
 *
 * The shape is the manager's own: a project is a project whichever backend
 * stores it, so there is nothing to translate here.
 */
export const BffRepoSchema = RepoSchema.extend({
  currentBranch: z.string().optional(),
  /**
   * The workspace this checkout is, when it is a workspace rather than a
   * checkout of its own.
   *
   * A sibling list is not only checkouts: the agent's own worktrees sit next
   * to them, and a client that draws one has to be able to say which is which.
   * So the three fields that tell a workspace apart are part of the shape, and
   * they are optional because most projects are not workspaces.
   */
  workspaceId: z.string().optional(),
  workspaceType: z.string().optional(),
  workspaceName: z.string().optional(),
})
export type BffRepo = z.infer<typeof BffRepoSchema>

/**
 * The projects.
 *
 * It comes back under the name of what it is, like everything else in this
 * layer: a listing that is a bare array is a shape the client has to learn
 * twice - once here and once wherever else a list of things comes back.
 */
export const BffRepoListResponseSchema = z.object({
  repos: z.array(BffRepoSchema),
})
export type BffRepoListResponse = z.infer<typeof BffRepoListResponseSchema>

/**
 * One project.
 */
export const BffRepoResponseSchema = z.object({
  repo: BffRepoSchema,
})
export type BffRepoResponse = z.infer<typeof BffRepoResponseSchema>

/**
 * The other checkouts of the same project.
 */
export const BffRepoSiblingsResponseSchema = z.object({
  siblings: z.array(BffRepoSchema),
})
export type BffRepoSiblingsResponse = z.infer<typeof BffRepoSiblingsResponseSchema>

/**
 * A project that is no longer there.
 *
 * The delete still happened and the person still asked for it, so it is not a
 * failure. But "deleted, and the conversations are definitely gone" and
 * "deleted, and some conversations are still on disk" must not look the same
 * - a leftover conversation is exactly what comes back if the project is
 * added again. The same for a row whose stored path was refused: it leaves
 * the list, and the files it pointed at stay.
 */
export const BffRepoDeleteResponseSchema = z.object({
  deleted: z.literal(true),
  sessionsDeleted: z.number().int().nonnegative(),
  sessionsPurgeIncomplete: z.boolean(),
  filesRemoved: z.boolean(),
  refusal: z.string().optional(),
})
export type BffRepoDeleteResponse = z.infer<typeof BffRepoDeleteResponseSchema>

/**
 * The order the projects are in.
 */
export const BffRepoOrderResponseSchema = z.object({
  ordered: z.literal(true),
})
export type BffRepoOrderResponse = z.infer<typeof BffRepoOrderResponseSchema>

/**
 * The order the projects are in, as it is asked for.
 *
 * It is the list of the projects' numbers, in the order they should come. The
 * projects that are not in the list are not thrown away - they keep their own
 * order, behind the ones that are - so a client that moves one project does
 * not have to know about all the others to move it.
 */
export const BffRepoOrderRequestSchema = z.object({
  order: z.array(z.number().int()),
})
export type BffRepoOrderRequest = z.infer<typeof BffRepoOrderRequestSchema>

/**
 * The projects that were found on disk.
 */
export const BffRepoDiscoverResponseSchema = z.object({
  discovered: DiscoverReposResponseSchema,
})
export type BffRepoDiscoverResponse = z.infer<typeof BffRepoDiscoverResponseSchema>


