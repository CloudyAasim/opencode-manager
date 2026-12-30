# The layer the web client talks to

> Not the versioned API. The versioned API (`docs/api/v1.md`) is the contract
> for native clients: one agent, one working directory, one request at a time.
> This is the contract for the web client, which wants something different.

## Why there is a layer at all

The web client used to ask the agent for its sessions directly, and it did the
server's work itself: it held a list of working directories, asked the agent
for one page from each of them, merged the pages, and kept one cursor per
directory so it could ask for the next page of each in turn.

That is a server's job wearing a client's clothes. The browser paid for N
round trips to draw one list, and every place that draws a list had to know
how to merge pages.

So the client asks this layer, and this layer asks the layers underneath. The
client never reaches for `/api/v1` itself: that contract is explicitly allowed
to move, and a client bound to it would move with it.

## Query parameters

| Parameter | Meaning |
| --- | --- |
| `directories` | A working directory to list. Repeat it for more than one. |
| `agent` | Which registered agent answers. Omit it and the default agent answers. |
| `limit` | How many sessions to return **per directory**. |
| `search` | A word to look for among the sessions. |
| `cursors` | A JSON object of `directory` to cursor, from a previous answer. |

`limit` is per directory, exactly as it was when the client did this itself: a
client that asked for twenty-five sessions and had three directories got
seventy-five, and it still gets seventy-five.

## Endpoints

| Method | Path | What it does | Shape |
| --- | --- | --- | --- |
| `GET` | `/api/bff/sessions` | The sessions of one or more working directories | `BffSessionListResponse` |
| `POST` | `/api/bff/sessions` | A new conversation, in a named working directory | `SessionResponse` |
| `GET` | `/api/bff/sessions/:id` | One conversation, and where it lives | `SessionResponse` |
| `PATCH` | `/api/bff/sessions/:id` | A conversation's new title | `SessionResponse` |
| `DELETE` | `/api/bff/sessions/:id` | A conversation, gone | `DeletedResponse` |
| `POST` | `/api/bff/sessions/:id/abort` | Stop what the conversation is doing | `AcceptedResponse` |
| `GET` | `/api/bff/sessions/:id/messages` | What was said in one conversation | `MessageListResponse` |
| `POST` | `/api/bff/sessions/:id/prompts` | Saying something to one conversation | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/revert` | Taking a message back | `SessionResponse` |
| `POST` | `/api/bff/sessions/:id/permissions/:permissionId/reply` | Answering a permission request | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/questions/:questionId/reply` | Answering a question | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/questions/:questionId/reject` | Turning a question down | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/commands` | Running a command in one conversation | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/summarize` | Shortening one conversation | `AcceptedResponse` |
| `POST` | `/api/bff/sessions/:id/fork` | Taking a copy of one conversation | `SessionResponse` |
| `POST` | `/api/bff/sessions/:id/shell` | Running a command in one conversation's own shell | `AcceptedResponse` |
| `GET` | `/api/bff/pending` | What the agent is waiting for, across one or more working directories | `PendingListResponse` |
| `GET` | `/api/bff/status` | How busy every conversation is, across one or more working directories | `BffConversationStatusResponse` |
| `GET` | `/api/bff/commands` | The commands the agent knows | `BffCommandListResponse` |
| `GET` | `/api/bff/working-modes` | The ways of working a conversation can be had in | `BffWorkingModeListResponse` |
| `GET` | `/api/bff/defaults` | What the agent does by default | `BffAgentDefaultsResponse` |
| `GET` | `/api/bff/providers` | The models that may be picked | `BffProviderListResponse` |
| `GET` | `/api/bff/files` | A file, or the listing of a folder | `BffFileResponse` |
| `GET` | `/api/bff/files/range` | Part of a file, by line | `BffFileRangeResponse` |
| `GET` | `/api/bff/files/ignored-paths` | The paths a folder's archive leaves out | `BffIgnoredPathsResponse` |
| `GET` | `/api/bff/files/browse` | The folders a person may open | `BffBrowseResponse` |
| `GET` | `/api/bff/files/raw` | The file as it is on disk | bytes |
| `GET` | `/api/bff/files/download` | The file as a download | bytes |
| `GET` | `/api/bff/files/download-zip` | A folder as an archive | bytes |
| `POST` | `/api/bff/files` | Putting a file into a folder | `BffFileUploadResponse` |
| `PUT` | `/api/bff/files` | Writing a file | `BffFileWriteResponse` |
| `DELETE` | `/api/bff/files` | Taking a file away | `BffFileDeleteResponse` |
| `PATCH` | `/api/bff/files` | Changing lines of a file | `BffFilePatchResponse` |
| `POST` | `/api/bff/files/rename` | Moving a file | `BffFileMoveResponse` |
| `POST` | `/api/bff/files/copy` | Copying a file | `BffFileMoveResponse` |
| `GET` | `/api/bff/files/search` | The files that match a word | `BffFileSearchResponse` |
| `GET` | `/api/bff/directory-files` | The files of one kind, in the configuration directory | `BffDirectoryFileListResponse` |
| `GET` | `/api/bff/directory-files/content` | One of those files, and what is written in it | `BffDirectoryFileResponse` |
| `PUT` | `/api/bff/directory-files` | Writing one of those files | `BffDirectoryFileSaveResponse` |
| `DELETE` | `/api/bff/directory-files` | Taking one of those files away | `BffDirectoryFileDeleteResponse` |
| `POST` | `/api/bff/directory-files/install` | Putting a folder of those files there | `BffDirectoryFileInstallResponse` |
| `GET` | `/api/bff/skills` | The skills the manager knows | `BffSkillListResponse` |
| `GET` | `/api/bff/skills/:name` | One of those skills | `BffSkillResponse` |
| `POST` | `/api/bff/skills` | Writing a skill down | `BffSkillSaveResponse` |
| `PUT` | `/api/bff/skills/:name` | Writing a skill down again | `BffSkillSaveResponse` |
| `DELETE` | `/api/bff/skills/:name` | Taking a skill away | `BffSkillDeleteResponse` |
| `POST` | `/api/bff/skills/install` | Putting a skill there | `BffSkillInstallResponse` |
| `GET` | `/api/bff/repos` | The projects | `BffRepoListResponse` |
| `GET` | `/api/bff/repos/:id` | One project | `BffRepoResponse` |
| `POST` | `/api/bff/repos` | Making a project | `BffRepoResponse` |
| `PATCH` | `/api/bff/repos/:id` | Naming a project again | `BffRepoResponse` |
| `DELETE` | `/api/bff/repos/:id` | A project that is no longer there | `BffRepoDeleteResponse` |
| `PUT` | `/api/bff/repos/order` | The order the projects are in | `BffRepoOrderResponse` |
| `GET` | `/api/bff/repos/:id/siblings` | The other checkouts of the same project | `BffRepoSiblingsResponse` |
| `POST` | `/api/bff/repos/discover` | The projects that were found on disk | `BffRepoDiscoverResponse` |
| `GET` | `/api/bff/repos/:id/git/status` | What git says about one project | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/git-status-batch` | What git says about several projects at once | `BffGitStatusBatchResponse` |
| `GET` | `/api/bff/repos/:id/git/diff` | One file's patch text | `BffGitDiffResponse` |
| `GET` | `/api/bff/repos/:id/git/diff-full` | One file's diff, with what git counted in it | `BffGitDiffResponse` |
| `POST` | `/api/bff/repos/:id/git/fetch` | Fetching from the remote | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/pull` | Pulling from the remote | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/commit` | Making a commit | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/push` | Pushing to the remote | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/stage` | Staging paths | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/unstage` | Unstaging paths | `BffGitStatusResponse` |
| `POST` | `/api/bff/repos/:id/git/discard` | Throwing changes away | `BffGitStatusResponse` |
| `GET` | `/api/bff/repos/:id/git/commit/:hash` | One commit, and the files it touched | `BffGitCommitResponse` |
| `GET` | `/api/bff/repos/:id/git/commit/:hash/diff` | One file's diff inside a commit | `BffGitDiffResponse` |
| `GET` | `/api/bff/repos/:id/git/log` | The commits the log has | `BffGitLogResponse` |
| `POST` | `/api/bff/repos/:id/git/reset` | Resetting to a commit | `BffGitStatusResponse` |
| `GET` | `/api/bff/repos/:id/git/branches` | The branches, and how far the current one is from its upstream | `BffGitBranchListResponse` |
| `POST` | `/api/bff/repos/:id/access` | A visit that was recorded | `BffRepoAccessedResponse` |
| `PATCH` | `/api/bff/repos/:id/git-credential` | The git credential this project uses | `BffRepoResponse` |
| `POST` | `/api/bff/repos/:id/workspaces` | A worktree made for this project | `BffRepoWorkspaceResponse` |
| `DELETE` | `/api/bff/repos/:id/workspaces/:workspaceId` | A worktree taken away | `BffRepoWorkspaceDeletedResponse` |
| `POST` | `/api/bff/repos/:id/pull` | This project, brought up to date with its remote | `BffRepoResponse` |
| `POST` | `/api/bff/repos/:id/branch/switch` | Another branch, checked out | `BffRepoResponse` |
| `POST` | `/api/bff/repos/:id/branch/create` | Another branch, made | `BffRepoResponse` |
| `GET` | `/api/bff/repos/:id/download` | The project, as a file | bytes (a zip) |
| `POST` | `/api/bff/repos/:id/reset-permissions` | The permissions this project runs with, put back | `BffRepoPermissionsResetResponse` |
| `GET` | `/api/bff/assistant-mode` | The assistant's own workspace: its files, its skills, its agent | `BffAssistantModeStatusResponse` |
| `GET` | `/api/bff/assistant-mode/contents` | What is in the assistant's directory | `BffAssistantWorkspaceContentsResponse` |
| `POST` | `/api/bff/assistant-mode` | The assistant's workspace, written again | `BffAssistantModeStatusResponse` |
| `POST` | `/api/bff/assistant-mode/reset` | The assistant's directory, taken away and written again | `BffAssistantModeStatusResponse` |
| `GET` | `/api/bff/mcp` | The tool servers the agent knows | `BffMcpServerListResponse` |
| `POST` | `/api/bff/mcp` | Adding a tool server | `AcceptedResponse` |
| `POST` | `/api/bff/mcp/:name/connect` | Starting a tool server | `AcceptedResponse` |
| `POST` | `/api/bff/mcp/:name/disconnect` | Stopping a tool server | `AcceptedResponse` |
| `POST` | `/api/bff/mcp/:name/auth/authenticate` | Asking a tool server to authorize itself | `AcceptedResponse` |
| `POST` | `/api/bff/mcp/:name/auth/callback` | Finishing an authorization | `AcceptedResponse` |
| `DELETE` | `/api/bff/mcp/:name/auth` | Taking the authorization away | `AcceptedResponse` |
| `GET` | `/api/bff/provider-auth/methods` | How each provider may be logged in | `BffProviderAuthMethodsResponse` |
| `POST` | `/api/bff/provider-auth/:providerId/authorize` | Starting an authorization | `BffProviderOAuthAuthorizationResponse` |
| `POST` | `/api/bff/provider-auth/:providerId/callback` | Finishing an authorization | `AcceptedResponse` |
| `GET` | `/api/bff/provider-auth/credentials` | The providers that have credentials | `BffProviderCredentialListResponse` |
| `POST` | `/api/bff/provider-auth/credentials/:providerId` | Writing a credential down | `AcceptedResponse` |
| `DELETE` | `/api/bff/provider-auth/credentials/:providerId` | Taking a credential away | `AcceptedResponse` |
| `GET` | `/api/bff/config` | The configuration the agent runs with | `BffConfigurationResponse` |
| `PUT` | `/api/bff/config` | Writing the configuration | `BffConfigurationSaveResponse` |
| `GET` | `/api/bff/config/effective` | What the agent is actually running with | `BffEffectiveConfigurationResponse` |

## The shapes

### `BffSessionListResponse`

| Field | Type | Meaning |
| --- | --- | --- |
| `sessions` | `Session[]` | Every session of every named directory, newest first |
| `cursors` | object | Where the next page of each directory starts |

A `Session` is the versioned API's `Session` - there is one truth about what a
session is. What this layer adds is the part that is its own: several
directories at once, and a cursor for each of them.

A session that the agent does not place is given the directory it was asked
about: the agent answered "the sessions of this directory", and a session with
no place belongs to nobody - which is a different answer from "not yours".

A directory that has no entry in `cursors` has no more pages. The agent said
so, and saying it again would cost a round trip.

### `PendingListResponse`

| Field | Type | Meaning |
| --- | --- | --- |
| `permissions` | `PendingPermission[]` | The permissions the agent is waiting for |
| `questions` | `PendingQuestion[]` | The questions the agent is waiting for |

A `PendingPermission` and a `PendingQuestion` are the versioned API's - there
is one truth about what a pending request is. What this layer adds is the
part that is its own: several directories at once.

The client used to ask for this itself: two requests per working directory -
the pending permissions of it and the pending questions of it - and it worked
out which conversation each request belonged to. That is the server's job.

A request belongs to a conversation, so the conversation decides whose it is.

### One conversation

The client used to name the working directory next to every conversation it
asked about, because the versioned API speaks to one agent in one directory at
a time. Here it names the conversation, and this layer works out where the
conversation lives.

It works it out in three steps, and the first one that answers wins:

1. **The ledger knows.** It recorded the directory when the conversation came
   into existence, and it is the authority: a conversation can sit in one
   person's checkout and still belong to another.
2. **The agent knows.** Asked about the conversation itself, an agent says
   where it was worked on.
3. **The caller's own directories know.** A conversation from before the
   ledger existed is looked for in the directories the caller named, and the
   one it turns up in is the place it belongs.

So `directories` is still accepted by every endpoint that takes one
conversation - it is the third step, and it is a fallback rather than the
answer. A client that knows a conversation's directory does not have to say
which one it is; a client that does not know it says the directories it works
in, and this layer finds the conversation among them.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `POST /api/bff/sessions` | `{ "title"?: string, "directory": string }` | `SessionResponse` |
| `PATCH /api/bff/sessions/:id` | `{ "title": string }` | `SessionResponse` |
| `DELETE /api/bff/sessions/:id` | - | `DeletedResponse` |
| `POST /api/bff/sessions/:id/abort` | - | `AcceptedResponse` |

A conversation that is created here is written down in the ledger with the
person who asked for it, in the same moment the conversation comes into
existence - which is what lets every later request tell one person's
conversation from another's.

### The conversation itself

Reading the conversation, saying something to it and taking a message back are
this layer's job too, for the same reason the list is: the client would
otherwise have to know which agent is behind the conversation and which working
directory it lives in before it could ask anything about it.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/sessions/:id/messages` | - | `MessageListResponse` |
| `POST /api/bff/sessions/:id/prompts` | `SendPromptRequest` | `AcceptedResponse` |
| `POST /api/bff/sessions/:id/revert` | `SessionRevert` | `SessionResponse` |

The messages are the versioned API's messages - there is one truth about what a
message is - and the prompt is the versioned API's prompt: the words, the files
that go with them, and the model and the agent that should answer all travel
together, so the conversation is answered the way the caller asked for it and
not the way the server felt like.

A prompt that says nothing is not a prompt: the request has to carry words or a
file to hand over, so a caller who meant to say something cannot end up with an
empty turn in the conversation and no idea why.

Taking a message back rolls the conversation back to the message that is named.
The agent does the taking; the answer is the conversation as it is afterwards,
read back rather than guessed at.

### What the conversation is waiting for

A permission and a question both hang on a conversation, so the conversation
decides whose they are - and the client names the conversation, the same way it
names one everywhere else.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `POST /api/bff/sessions/:id/permissions/:permissionId/reply` | `PermissionReply` | `AcceptedResponse` |
| `POST /api/bff/sessions/:id/questions/:questionId/reply` | `QuestionReply` | `AcceptedResponse` |
| `POST /api/bff/sessions/:id/questions/:questionId/reject` | - | `AcceptedResponse` |

A permission is answered once, always, or not at all. A question may have more
than one part, and the answers come back in the order the parts were asked.

### How busy everything is

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/status` | - | `BffConversationStatusResponse` |

One request for every directory, the way the session list is one request for
every directory. The statuses are the versioned API's - there is one truth
about how busy a conversation is - and the event stream says them in the same
words, because a client that hears about a status and asks for it must not
have to know which dialect it is holding.

A status belongs to a conversation, so it is narrowed to the caller the same
way the conversation list is.

### The agent's own face

The commands the agent knows, the ways of working a conversation can be had in,
and what the agent does by default. The client used to ask the agent for all
three itself, and it held the agent's own words about them - so every place
that drew a command palette, or let a person pick a way of working, had to
speak those words too.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/commands` | - | `BffCommandListResponse` |
| `GET /api/bff/working-modes` | - | `BffWorkingModeListResponse` |
| `GET /api/bff/defaults` | - | `BffAgentDefaultsResponse` |

The commands are the versioned API's `Command`s, the ways of working are the
versioned API's `WorkingMode`s, and the defaults are the versioned API's
`AgentDefaults` - there is one truth about what a command is, whichever agent
is behind it.

The word "agent" is taken by the program that does the work, so the ways of
working have a word of their own: a `WorkingMode` is what the agent is called
when it is doing the work rather than the program that is doing it.

`AgentDefaults` carries two things and no more: the model a conversation
starts on, and the way of working it starts in. The rest of an agent's
configuration is its own business - translating all of it would turn the
answer into a report on one agent rather than a word all of them share.

These three are not a person's, so they are not narrowed to the caller the way
a conversation is. The working directories they are read from are the
caller's, though: a directory that is not yours is not yours to read the
agent's own words out of.

When several directories are named, the first one answers - a command or a
way of working that two directories both have is the same one. The defaults
are one answer and not a list, so the first directory answers them too.

### The catalogue of models

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/providers` | - | `BffProviderListResponse` |
| `GET /api/bff/files/search` | - | `BffFileSearchResponse` |

The client used to ask the agent for its catalogue itself, by building the
agent's own path, and it got the agent's own catalogue back: megabytes long,
in the agent's vocabulary, and with the provider's credentials in it. Every
place that drew a model picker had to speak those words too.

| Field | Type | Meaning |
| --- | --- | --- |
| `providers` | `Provider[]` | Every provider the agent knows, and the models of each |
| `default` | object | The model each provider starts on, by provider name |

A `Provider` and a `Model` are the versioned API's - there is one truth about
what a model is. A model is known by one name: the one it is known by inside
its provider, which is also the name a conversation is started with. A model
that says nothing about its cost has an unknown cost rather than a free one,
so the cost, the limits, the capabilities and the modalities may all be null.

The credentials do not travel. A client that draws a picker needs to know
which provider is ready to be used and which models it has; the rest is the
provider's business, and the browser is not where it belongs.

The catalogue belongs to the agent rather than to a working directory, so the
directory is named only so that the layer can say whose agent it is. The
client asks this layer once, and every place that draws a picker reads the
same answer.

### The files

The client used to ask the manager for files itself, at `/api/files` and
`/api/filesystem/browse`, and those doors answered in the manager's own shape:
a flat `{"error": "..."}` on the way out. So the browser knew two ways of
hearing "no" about the same kind of thing, and the sentences it heard for a
file that was not there were the manager's - five ways to say one thing.

Now the family is here, in one place, answering in one shape. The JSON answers
come back wrapped in the name of what they are, and the downloads are bytes -
a byte is a byte, and a download that came wrapped in a JSON envelope would
have to be unwrapped before it could be saved.

| Endpoint | Answer |
| --- | --- |
| `GET /api/bff/files?path=<path>` | `{ "file": FileInfo }` - the file, or the listing of a folder |
| `GET /api/bff/files/range?path=<path>&startLine=<n>&endLine=<n>` | `{ "chunk": ChunkedFileInfo }` |
| `GET /api/bff/files/ignored-paths?path=<path>` | `{ "ignoredPaths": ["..."] }` |
| `GET /api/bff/files/browse?path=<path>` | `{ "browse": BrowseDirectoryResponse }` |
| `GET /api/bff/files/raw?path=<path>` | the bytes of the file |
| `GET /api/bff/files/download?path=<path>` | the bytes, as a download |
| `GET /api/bff/files/download-zip?path=<path>` | the bytes of an archive of the folder |
| `POST /api/bff/files?path=<path>` | `{ "file": { "name", "path", "size" } }` - a file put there |
| `PUT /api/bff/files?path=<path>` | `{ "file": FileInfo }` - a file written |
| `DELETE /api/bff/files?path=<path>` | `{ "deleted": true }` |
| `PATCH /api/bff/files?path=<path>` | `{ "patched": { "success", "totalLines" } }` |
| `POST /api/bff/files/rename?path=<path>` | `{ "file": FileInfo }` - the file it became |
| `POST /api/bff/files/copy?path=<path>` | `{ "file": FileInfo }` - the file it became |

Moving and copying have a door of their own rather than one door with a word
in the body that says which one it is: the answers are different shapes, and a
door that answers in more than one shape is a door the client has to learn
twice.

The path is the client's to name, and it is checked against the caller's own
roots - the same check the manager's doors did, in the same place.

Two different things can be missing from that path, and they are not the same
thing. An **empty** path is the client's name for the workspace root - that is
how the file browser asks for it - and the listing answers with the root. A
path that was **not named at all** is a question without a subject, and the
door refuses it with `bad_request`. The doors that read a file - the bytes, the
parts of a file, the moves, the copies - refuse an empty name too: "empty
means the root" is a fact about the listing, not about deleting things.

### The files of the configuration directory

The commands and the agents that an agent reads are written down as markdown
files next to the configuration, not inside the configuration document, so
they are a family of their own. Where they sit is the manager's business -
this layer is supposed to say the same thing to every backend - so it names
them by what they are and not by where they are.

The browser used to ask the manager for them itself, at
`/api/settings/opencode-directory-files`, and those doors answered in the
manager's own shape. So the browser knew two ways of hearing "no" about the
same kind of thing, and the sentence it heard for a file that was not there
was the manager's: "File not found", which says nothing about which file.

So the family is here now, in one place, answering in one shape.

| Endpoint | Answer |
| --- | --- |
| `GET /api/bff/directory-files?kind=<kind>` | `{ "files": [{ "kind", "name", "relativePath" }] }` |
| `GET /api/bff/directory-files/content?kind=<kind>&relativePath=<path>` | `{ "file": { "kind", "name", "relativePath", "content" } }` |
| `PUT /api/bff/directory-files` | `{ "file": { "kind", "name", "relativePath" }, "restartRequired": true }` |
| `DELETE /api/bff/directory-files?kind=<kind>&relativePath=<path>` | `{ "deleted": true, "restartRequired": true }` |
| `POST /api/bff/directory-files/install` | `{ "installed": { "kind", "filesInstalled" }, "restartRequired": true }` |

Two things are named, and they are named separately: **which kind** of file
(`agents` or `commands`), and **which file** inside it. A request that did not
name the kind is refused with "Name which kind of files: agents or commands";
a kind that is not one of the two is refused with "The kind must be agents or
commands"; a request that did not name the file is refused with "Name the file
to read", "to write" or "to remove". Not naming something and naming
something wrong are two different facts, and one sentence that covered both
would answer the wrong half of the question half the time.

The path inside the kind's own directory is the service's to read: the layer
hands it over as it was named and lets the service say what it means. "It is
not there" is said by the error that means it, and it is the one sentence the
whole server says it in - `No file is known under
".config/opencode/commands/missing.md"` - and it names the file as the
workspace has it, so a person who is told where to look can go and look.

The upload is the one door that takes bytes in: a multipart form with a
`kind`, a `fileManifest` and the files themselves. What it answers with is
the list of what landed, under the name of what it is, so a person who
uploaded a folder can see what arrived and which file did not.

`restartRequired` says that the agent is not running the files that were just
written down: they are on disk, and the agent has not read them again yet.

### The files that match a word

`GET /api/bff/files/search?query=<word>` answers with the paths that match.

| Field | Type | Meaning |
| --- | --- | --- |
| `files` | `string[]` | The paths, as the agent knows them |

The paths come back whole, and relative to the working directory they are in:
a path that is not the whole path is not a path.

A file search is about a working directory, so one has to be named, and it has
to be the caller's - a directory that is not yours is refused rather than
searched. A search without a word is a bad request, not an empty list.

### The skills

A skill is a folder of instructions an agent reads when the work calls for
it. The browser used to ask the manager for them itself, at six doors in the
manager's own shape: a bare array for the listing, and a flat `{"error":
"..."}` for everything that went wrong. So the browser knew two ways of
hearing "no" about the same kind of thing, and the sentences it heard were
the manager's.

Worse, the status code was read out of the wording. The service already knew
what had happened - it throws a typed error for "it is not there", for "it is
already there", for "that repository is not there" - and the door threw that
knowledge away and read the message instead, looking for a word that meant
409 and a word that meant 404. A sentence that was reworded would have changed
what the server said about it.

So the family is here now, in one place, answering in one shape: the answers
come back under the name of what they are, and the status comes from the kind
of failure rather than from its wording.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/skills?repoId=<n>&directory=<path>` | - | `BffSkillListResponse` |
| `GET /api/bff/skills/:name?scope=<scope>&repoId=<n>` | - | `BffSkillResponse` |
| `POST /api/bff/skills` | `CreateSkillRequest` | `BffSkillSaveResponse` |
| `PUT /api/bff/skills/:name?scope=<scope>&repoId=<n>` | `UpdateSkillRequest` | `BffSkillSaveResponse` |
| `DELETE /api/bff/skills/:name?scope=<scope>&repoId=<n>` | - | `BffSkillDeleteResponse` |
| `POST /api/bff/skills/install` | `InstallSkillFromGithubRequest`, or a multipart form | `BffSkillInstallResponse` |

Two things are named, and they are named separately: **which scope** the
skill is in (`global` or `project`), and **which skill** inside it. A request
that did not name the scope is refused with "Name which scope: global or
project"; a scope that is not one of the two is refused with "The scope must
be global or project". Not naming something and naming something wrong are
two different facts, and one sentence that covered both would answer the
wrong half of the question half the time.

A scope of `project` names a repository as well, and a repository that is not
the caller's is refused rather than read - as is a directory that is not the
caller's own.

The failure says what kind it is, not how it was worded: a skill that is not
there is a `404`, a skill that is already there is a `409`, and a request
that could not be understood is a `400`.

A skill that is not there is said the way the other families say it - once,
by the error that means it - and it says which scope was looked in, because a
skill of the whole host and a skill of one project are not the same skill:

```json
{ "error": { "code": "not_found", "message": "No global skill is known under \"deploy\"" } }
```

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | The name the skill is known by |
| `description` | `string` | The one line that says when the skill is for |
| `body` | `string` | The instructions themselves |
| `scope` | `"global" \| "project"` | Whether the skill is everybody's or one project's |
| `location` | `string` | Where the skill sits on this host |
| `repoId` | `number \| null` | Which project it belongs to, when it belongs to one |
| `repoName` | `string \| null` | The name of that project |

`location` is the manager's own fact rather than the layer's: it is useful to
a person who wants to go and look, and it says nothing about how any backend
stores a skill.

The install is the one door that takes bytes in, or a place to fetch them
from: a folder of markdown files picked in the browser, or a tree on a code
host. What it answers with is the list of what landed, under the name of what
it is, so a person who installed a skill can see what arrived and which file
did not.

`restartRequired` says that the agent is not running the skills that were
just written down: they are on disk, and the agent has not read them again
yet.

### The projects

A project is the thing the browser calls a project: a checkout it can open a
conversation in. The browser used to ask the manager for them itself - twenty
doors in the manager's own shape: a bare array for the listing, and a flat
`{"error": "..."}` for everything that went wrong.

So the browser knew two ways of hearing "no" about the same kind of thing, and
the sentences it heard were the manager's. Worse, the listing came back as a
bare array - so a list that was refused and a list that was empty looked the
same, and the client read the refusal as "there are no projects". That is a
different fact, and a much worse one.

And "there is no project under that number" was said six different ways in
this server - "Repo not found", "Repository not found", "Repository with id 5
not found", "Repo not found: 5", and two more that said it about an address
rather than about a project. Six sentences for one fact, on one screen, from
one server.

So the family is here now, in one place, answering in one shape: the answers
come back under the name of what they are, and a refusal says which kind of
refusal it is.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/repos` | - | `BffRepoListResponse` |
| `GET /api/bff/repos/:id` | - | `BffRepoResponse` |
| `POST /api/bff/repos` | `CreateRepoRequest` | `BffRepoResponse` |
| `PATCH /api/bff/repos/:id` | `UpdateRepoRequest` | `BffRepoResponse` |
| `DELETE /api/bff/repos/:id` | - | `BffRepoDeleteResponse` |
| `PUT /api/bff/repos/order` | `{ "order": number[] }` | `BffRepoOrderResponse` |
| `GET /api/bff/repos/:id/siblings` | - | `BffRepoSiblingsResponse` |
| `POST /api/bff/repos/discover` | `DiscoverReposRequest` | `BffRepoDiscoverResponse` |

The manager's own doors for the project are gone - one family, one door - and
asking the manager for one of them answers "there is no such door here" rather
than the project's sentence. "There is no project under that number" is a fact
about a project, and those paths are not about a project any more; a path that
answers two ways - one way for a project the caller can reach and another for
one they cannot - is saying something other than what it means. The manager
keeps the rest of a project's surface - the work surfaces, the schedules - and
those still answer in its own shape.

The listing comes back as `{ "repos": [...] }` and not as a bare array: a
listing that is a bare array is a shape the client has to learn twice - once
here and once wherever else a list of things comes back.

A project is made from an address or from a folder, and a body that says
neither has not named a project - it has named a wish. That refusal is the
shape's own sentence, so the shape and the door say the same thing:

```json
{ "error": { "code": "bad_request", "message": "Name where the project comes from: a repository address or a local folder" } }
```

An address does not have to be a URL. `git@github.com:owner/name.git` is how
most people write one, and the clone - not the shape - is the thing that
knows whether an address is real.

A project that is not there is said the way the other families say it - once,
by the error that means it - and it names the project by the number the client
asked for:

```json
{ "error": { "code": "not_found", "message": "No project is known under id 5" } }
```

That one sentence answers both halves of the question. A project that is not
the caller's is answered with the same words and the same status, because a
status code that told the two apart would let anybody sweep the numbers and
learn which projects are on this server. To the person who asked, there is
none.

The assistant project is nobody's to change, so renaming it and deleting it
are refused with one sentence between them - it is one rule, and a rule said
two ways would have been two rules to read.

The delete still happened and the person still asked for it, so it is not a
failure. But "deleted, and the conversations are definitely gone" and
"deleted, and some conversations are still on disk" must not look the same -
the whole bug was silence. So the answer says which of the two it was:

```json
{ "deleted": true, "sessionsDeleted": 3, "sessionsPurgeIncomplete": false, "filesRemoved": true }
```

`currentBranch` is what the branch is right now, not what it was when the
project was added: the two come apart the moment somebody checks out
something else, and a project that says "main" while the working copy is on a
feature branch is a project the app will send the wrong work to.

The siblings are the other checkouts of the same project and the worktrees
that sit next to them, and the answer says which is which.

### The git operations

A project's git state is not the project. It is what git says about the
checkout on this server's disk right now - which branch it is on, what has
changed, what the log says, what a diff looks like - and the browser used to
ask the manager for it in the manager's own shape: a bare object for a status,
a bare string for a patch, and git's own three-field refusal
`{"error": ..., "detail": ..., "code": ...}` for everything that went wrong.

So the browser knew a second way of hearing "no" on the same screens where
every other family already answered in the layer's. And it could not show that
refusal without reading it, so it read it with sentences of its own: it
rewrote the server's sentence about a push with no upstream into advice that
contradicted it, and it turned every 404 into "Repository or file not found" -
which is wrong for a commit, wrong for a branch and wrong for a project.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/repos/:id/git/status` | - | `BffGitStatusResponse` |
| `POST /api/bff/repos/git-status-batch` | `{ "repoIds": number[] }` | `BffGitStatusBatchResponse` |
| `GET /api/bff/repos/:id/git/diff` | `?path=` | `BffGitDiffResponse` |
| `GET /api/bff/repos/:id/git/diff-full` | `?path=&includeStaged=` | `BffGitDiffResponse` |
| `POST /api/bff/repos/:id/git/fetch` | - | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/pull` | - | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/commit` | `{ "message": string, "stagedPaths"?: string[] }` | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/push` | `{ "setUpstream"?: boolean }` | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/stage` | `{ "paths": string[] }` | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/unstage` | `{ "paths": string[] }` | `BffGitStatusResponse` |
| `POST /api/bff/repos/:id/git/discard` | `{ "paths": string[], "staged"?: boolean }` | `BffGitStatusResponse` |
| `GET /api/bff/repos/:id/git/commit/:hash` | - | `BffGitCommitResponse` |
| `GET /api/bff/repos/:id/git/commit/:hash/diff` | `?path=` | `BffGitDiffResponse` |
| `GET /api/bff/repos/:id/git/log` | `?limit=&branch=` | `BffGitLogResponse` |
| `POST /api/bff/repos/:id/git/reset` | `{ "commitHash": string }` | `BffGitStatusResponse` |
| `GET /api/bff/repos/:id/git/branches` | - | `BffGitBranchListResponse` |

Every door that changes something answers with the status after the change, so
a client never has to guess what a fetch, a pull, a push, a commit, a stage, an
unstage, a discard or a reset did to the project.

A project that is not there, or is not the caller's, is answered exactly as the
projects family answers it - `No project is known under id N`, 404 - and a
request that cannot be placed on a person is answered with the one sentence
that means it. The batch door is not under a project's number, so the access
guard that watches that shape does not cover it: it narrows by hand, and a
request it cannot place on a person is refused rather than answered with
everything.

A project whose status git could not read is named in `unreadable` rather than
left out of the map. A project that is missing from `statuses` is a project this
answer says nothing about, and there are two reasons for that - the caller may
not have it, which is not this answer's to give away, and git could not read
it, which is. A client handed only the map reads the second as "nothing changed
here", and that is not what happened.

A git failure is the layer's envelope, and git's own reason travels in its
details, because the layer's vocabulary of codes is a coarse one: `conflict`
alone cannot tell a rejected push from a locked index, and a client that cannot
tell them apart shows the same words for both.

```json
{ "error": { "code": "conflict", "message": "Push rejected. Pull the latest changes first, then try again.", "details": { "reason": "PUSH_REJECTED", "detail": "To github.com:owner/name.git\n ! [rejected] main -> main (fetch first)" } } }
```

The sentence a person reads is the one git's own summary says. It is not
rewritten on the way to the screen: a sentence that says a thing twice, once
on the server and once in the browser, is two sentences that can disagree.

### The work surface

What you do to a project, besides looking at its git state: a visit recorded,
the git credential it uses, a worktree made or taken away, a pull, a branch
switched or made, the project as a file, and the permissions it runs with.

These were the manager's own doors, in the manager's own shape: a bare project
for the answers, `{"success": true}` for the two that only say they did it, and
a flat `{"error": "..."}` for every refusal - six sentences for six facts,
none of which said which fact it was. They answer here, in one shape: the
answers come back under the name of what they are, and a refusal says which
refusal it is.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `POST /api/bff/repos/:id/access` | - | `BffRepoAccessedResponse` |
| `PATCH /api/bff/repos/:id/git-credential` | `{ "credentialId"?: string \| null }` | `BffRepoResponse` |
| `POST /api/bff/repos/:id/workspaces` | - | `BffRepoWorkspaceResponse` |
| `DELETE /api/bff/repos/:id/workspaces/:workspaceId` | - | `BffRepoWorkspaceDeletedResponse` |
| `POST /api/bff/repos/:id/pull` | - | `BffRepoResponse` |
| `POST /api/bff/repos/:id/branch/switch` | `{ "branch": string }` | `BffRepoResponse` |
| `POST /api/bff/repos/:id/branch/create` | `{ "branch": string }` | `BffRepoResponse` |
| `GET /api/bff/repos/:id/download` | `?includeGit=&includePaths=` | bytes (a zip) |
| `POST /api/bff/repos/:id/reset-permissions` | - | `BffRepoPermissionsResetResponse` |

The download answers in bytes rather than in the envelope: a download is a
download, and wrapping it in JSON would only make the browser work harder to
save what it asked for.

Three of these are about work that belongs to the backend behind this server -
a worktree made or taken away, the permissions a project runs with - so they
are asked through the manager's answer rather than named here. The layer asks
for the work; it does not know which backend does it.

A git failure keeps git's own reason. The layer's codes are coarse: `conflict`
alone cannot tell a rejected push from a locked index, and those two have
different ways out. So the reason travels in the details, where a client can
tell them apart, and the sentence a person reads is git's own.

```json
{ "error": { "code": "upstream_error", "message": "Push rejected. Pull the latest changes first, then try again.", "details": { "reason": "PUSH_REJECTED", "detail": "To github.com:owner/name.git\n ! [rejected] main -> main (fetch first)" } } }
```

### The assistant's own workspace

The directory the assistant works in: the files it reads, the skills it has,
the agent it was written for, and everything the person put in there.

Four doors, and all four of them are about one directory. They were the
manager's own doors, and they were asked for **under a project's number** -
which was decoration. The browser always asked with the assistant's own
number, and the one door that reads the directory never looked at the number
at all: it answered about the assistant whichever project it was asked with.
So the question and the answer were two different things, and a door that
answers something other than what it was asked cannot be reasoned about.

Here the question is the thing itself: the assistant's workspace, of the
person asking. No project is named, so no project's access is at stake - the
workspace was the caller's own all along, and the answers say so.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/assistant-mode` | - | `BffAssistantModeStatusResponse` |
| `GET /api/bff/assistant-mode/contents` | - | `BffAssistantWorkspaceContentsResponse` |
| `POST /api/bff/assistant-mode` | `{ "overwriteAgentsMd"?: boolean, "overwriteOpenCodeConfig"?: boolean }` | `BffAssistantModeStatusResponse` |
| `POST /api/bff/assistant-mode/reset` | - | `BffAssistantModeStatusResponse` |

The answers come back under the name of what they are - `status`, `contents` -
and the things inside them are the manager's shape, because they are facts
about a directory on disk and not about this layer.

Two refusals, said apart:

- **A body that is not a JSON object** is a bad request (`The body must be a
  JSON object`), and a body whose fields are the wrong shape is a different
  bad request (`The body must say what to overwrite`), with the details naming
  the field. Before, both of them were a 500 - a request that was wrong was
  reported as a server that broke.
- **An account without a name** has no workspace of its own: the directory is
  named after the account, and the only one left without an account to name it
  after is the server's own - which every such account shares, and which the
  reset door deletes. So the door refuses (`This account has no name, so it has
  no assistant workspace of its own`) instead of answering about somebody
  else's workspace.

### The tool servers

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/mcp` | - | `BffMcpServerListResponse` |
| `POST /api/bff/mcp` | `{ "name": string, "config": McpServerConfig }` | `AcceptedResponse` |
| `POST /api/bff/mcp/:name/connect` | - | `AcceptedResponse` |
| `POST /api/bff/mcp/:name/disconnect` | - | `AcceptedResponse` |
| `POST /api/bff/mcp/:name/auth/authenticate` | - | `AcceptedResponse` |
| `POST /api/bff/mcp/:name/auth/callback` | `{ "code": string }` | `AcceptedResponse` |
| `DELETE /api/bff/mcp/:name/auth` | - | `AcceptedResponse` |

| Field | Type | Meaning |
| --- | --- | --- |
| `servers` | `McpServer[]` | Every tool server the agent knows, and what state each is in |

A `McpServer` is the versioned API's - there is one truth about what a tool
server is:

| Field | Type | Meaning |
| --- | --- | --- |
| `name` | `string` | The name it is configured under |
| `state` | `McpServerState` | What state it is in |
| `detail` | `string \| null` | What went wrong, when the agent said anything |
| `kind` | `"local" \| "remote" \| null` | Whether it runs here as a command, or somewhere else by address |
| `command` | `string[] \| null` | The command it runs, when it runs here |
| `url` | `string \| null` | The address it answers on, when it is somewhere else |
| `oauth` | `{ scope, clientId } \| null` | What it wants to be authorized for |

The client used to ask the agent about these itself: for the state of each
server, and for the document the servers are written down in. That document is
also where the credentials of every model provider on the host live - so
asking for it handed the browser the keys to every model this server can
reach - and the secret that belongs to an OAuth client was in it too.

So what comes back is the server rather than the document. The provider's
credentials do not travel, and the OAuth secret does not either: a client that
draws a list of servers has no reason to hold one. The manager reads that
secret out of the configuration itself when a server asks to be authorized.

A change to a server lands in a working directory when one is named, and a
directory that is not the caller's is refused. A change with no directory is a
change to the server as a whole - to every conversation on the host - so only
the administrator may make one. Adding a server is always everybody's business,
and so it is always the administrator's.

A server the agent did not speak of is `unknown`: it is written down, and
nobody has said whether it works.

A server that is not there at all is said by its name, and not by the name of
something else. The agent says "there is no such server", and this layer used
to answer "there is no such session" - a sentence about a different thing,
which sent the client looking for a conversation:

```json
{ "error": { "code": "resource_not_found", "message": "No tool server is known under \"probe-server\"",
             "details": { "resource": "tool server", "id": "probe-server" } } }
```

### How a model gets logged in

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/provider-auth/methods` | - | `BffProviderAuthMethodsResponse` |
| `POST /api/bff/provider-auth/:providerId/authorize` | `{ "method": number, "inputs": object \| null }` | `BffProviderOAuthAuthorizationResponse` |
| `POST /api/bff/provider-auth/:providerId/callback` | `{ "method": number, "code": string \| null }` | `AcceptedResponse` |
| `GET /api/bff/provider-auth/credentials` | - | `BffProviderCredentialListResponse` |
| `POST /api/bff/provider-auth/credentials/:providerId` | `{ "apiKey": string }` | `AcceptedResponse` |
| `DELETE /api/bff/provider-auth/credentials/:providerId` | - | `AcceptedResponse` |

There is no separate door for "does this one have credentials": the list says
which providers do, and asking again would be the same question twice.

| Field | Type | Meaning |
| --- | --- | --- |
| `methods` | object | The ways each provider may be logged in, by provider name |
| `authorization` | `ProviderOAuthAuthorization` | Where to go, and what to do there |
| `credentials` | `string[]` | The providers that have credentials |

A way of logging in is the versioned API's - there is one truth about what a
way of logging in is:

| Field | Type | Meaning |
| --- | --- | --- |
| `type` | `"oauth" \| "api"` | Whether a key is typed in, or an authorization is done elsewhere |
| `label` | `string` | What it is called |
| `prompts` | `PromptField[] \| null` | What the provider asks before it will let anybody in |

A question is flat rather than a choice of two shapes: a question that is not
a choice has no options, and a question that is always asked has no
condition. Saying "none" is one word; making the client ask which of the
fields is there is two.

| Field | Type | Meaning |
| --- | --- | --- |
| `type` | `"text" \| "select"` | Whether it is typed in or picked |
| `key` | `string` | What the answer is called |
| `message` | `string` | What the person is asked |
| `placeholder` | `string \| null` | What the person is shown before they answer |
| `options` | `{ label, value, hint }[] \| null` | The choices, when it is a choice |
| `when` | `{ key, value } \| null` | The answer that makes this question asked |

A condition is one answer, not a condition: the answer equals the value. The
agent spells that with an operator of its own, and this layer carries what the
condition means rather than how it is spelled - and drops a question whose
condition it does not understand, because asking it unconditionally would ask a
question that should not have been asked.

An authorization is the versioned API's as well:

| Field | Type | Meaning |
| --- | --- | --- |
| `url` | `string` | Where the person goes |
| `method` | `"auto" \| "code"` | Whether the provider answers on its own, or hands back a code |
| `instructions` | `string` | What the person is told to do while they are out |

The client used to ask the manager's own doors for these, and those doors
answered in the manager's older words - and, for the ways themselves, in the
agent's: a list of methods the client never checked against anything, and
errors that named the agent's own failures.

So the ways are asked for through the contract now, and the failures are said
in this layer's words. The reason travels in the details of the failure,
because the versioned vocabulary of codes is a coarse one - "bad request"
alone cannot tell a missing code from a rejected one:

```json
{ "error": { "code": "bad_request", "message": "The provider refused the authorization",
             "details": { "reason": "code_missing", "detail": "field: code" } } }
```

| Reason | Meaning |
| --- | --- |
| `invalid_request` | The request was not one the provider could answer |
| `bad_request` | The provider said no, and did not say why |
| `authorization_missing` | There is no authorization in progress to finish |
| `code_missing` | The provider wants a code, and there was none |
| `callback_failed` | The provider rejected the authorization |
| `validation_failed` | What was given did not pass the provider's checks |

The credentials are the manager's own - they are written into the
configuration of the person who typed them - and they are the one half of
this family that the agent is not asked about.

### What hangs on a conversation

The commands, the shell, the copy and the summary all hang on a conversation,
so the conversation decides whose they are - and the client names the
conversation, the same way it names one everywhere else.

| Endpoint | Body | Answer |
| --- | --- | --- |
| `POST /api/bff/sessions/:id/commands` | `SendCommandRequest` | `AcceptedResponse` |
| `POST /api/bff/sessions/:id/summarize` | `SummarizeRequest` | `AcceptedResponse` |
| `POST /api/bff/sessions/:id/fork` | `ForkRequest` | `SessionResponse` |
| `POST /api/bff/sessions/:id/shell` | `ShellRequest` | `AcceptedResponse` |

A command's answer and a shell's answer are messages in the conversation, so
they are read from there rather than carried back: a prompt's answer is not
carried back either, and the two are the same kind of thing.

A copy is a conversation like any other, and it belongs to whoever asked for
it - so it is written down in the ledger at the moment it is made, the same
way a conversation made through the browser's other door is.

### The event stream says the same thing in the same words

The client learns about a conversation that is happening from the event stream,
and the stream is translated into the same versioned dialect the answers are
in - so one cache slot holds one shape, and the client never has to hold the
agent's words and the layer's words at the same time.

What is translated is the shape of the conversation: a session appearing,
changing or going away, a message being written, a part of it arriving or
changing, a part being taken away, a message being removed, the session going
idle, being compacted, how busy it is, or failing. Everything else that travels
on the stream - the agent's to-do list, the permissions and the questions it is
waiting on - is passed through as it is, because none of it carries the shape
of the conversation.

A part of a conversation that arrives in a kind this layer does not know is not
dropped and not turned into text: it is called `other` and keeps whatever words
it had.

### The configuration

| Endpoint | Body | Answer |
| --- | --- | --- |
| `GET /api/bff/config` | - | `BffConfigurationResponse` |
| `PUT /api/bff/config` | `BffConfigurationUpdateRequest` | `BffConfigurationSaveResponse` |
| `GET /api/bff/config/effective` | - | `BffEffectiveConfigurationResponse` |

The configuration is the agent's own face - the last of it - and it is the one
document that holds the credentials of every model provider on the host. The
client used to ask the manager's own door for it, and that door answered with
the document as it is written down: four keys went into the browser that way,
on a server with four providers.

So the document is asked for here, and it travels with holes in it. Every
credential is the word that stands for one, and the path it was at is kept:

```json
{
  "configuration": {
    "path": "/workspace/.config/opencode/opencode.jsonc",
    "content": {
      "provider": { "acme": { "options": { "apiKey": "***", "baseURL": "https://acme.test" } } }
    },
    "rawContent": "{\n  \"provider\": { \"acme\": { \"options\": { \"apiKey\": \"***\" } } }\n}",
    "isValid": true,
    "updatedAt": 1730000000000,
    "sources": [],
    "revision": "9f2c…"
  }
}
```

A credential is a string under a name that says what it is - `apiKey`,
`clientSecret`, `token`, `password`. A name that does not say it is not a
credential, and it is said in the document as it is.

The document is the agent's, so the layer does not rename what is in it: the
shape of the document is the agent's shape. What the layer does is keep the
secrets out of it.

Writing it back is where the second rule lives. **This layer manages the
configuration, not the credentials.** A client that writes a different value at
a credential path is not changing a key - the server's own value goes back
there. A client that takes the provider away takes the key with it: the
container decides, and the container is the provider.

| Body | Meaning |
| --- | --- |
| `content` | The whole document as a document, or the text of one source file as it is written down |
| `source` | Which file to write, when the client says |
| `expectedRevision` | The revision the client read, so that two writers cannot both win |

The text form is what a person edits, and editing it keeps the comments and
the formatting. The server edits the text where it lies rather than
re-serializing it, and it puts its own credentials back in the text as well.

`restartRequired` says that the agent is not running the configuration that
was just written down: the change is on disk, and the agent has not read it
again yet.

An edit at a credential path that did not happen is named in the answer.
`overriddenCredentials` holds the paths where the client tried to change a
credential - by writing a value of its own, or by removing the line - and the
server's own value went back there instead:

```json
{
  "configuration": { "…": "…" },
  "restartRequired": true,
  "overriddenCredentials": ["provider.acme.options.apiKey"]
}
```

The write is not refused: everything else in it is applied. But it is not
silent either. A person who believes they revoked a key, and did not, is worse
off than one whose write was refused - so the places are named, and the way to
remove a key is to remove the provider it belonged to.

A write that somebody else made first is a `409` with the code `conflict` -
the request was fine, the world moved under it:

```json
{ "error": { "code": "conflict", "message": "The configuration was changed by another writer",
             "details": { "expectedRevision": "9f2c…", "actualRevision": "41ab…" } } }
```

The configuration is everybody's - every conversation on the host reads it -
so it is the administrator's to read and to write. Everybody else is refused
with a `403`, and the refusal happens before anything is read.

The effective configuration is the agent's own answer rather than the file:
the environment is expanded and the projects are merged into it. The keys are
in there too - expanded, but still keys - so it travels masked like the rest.

### What it refuses

- **No session, no list.** The same rule the rest of the server uses - one
  session, or no session - answering in the same envelope.
- **A directory that is not yours.** Naming it is refused, rather than the
  list quietly coming back empty.
- **A conversation that is not yours.** An agent knows about conversations, not
  about people: it answers with everything in a directory, and the question of
  whose conversations those are is answered here.
- **A pending request that is not yours.** A permission belongs to a
  conversation, so the conversation decides whose request it is.
- **A configuration that is not yours to change.** The configuration is the
  whole host's, so only the administrator may read it or write it.
- **A path that is not yours.** A file is a path, and a path outside the
  caller's own roots is refused rather than read.
- **A file that is not there.** Said once, by the error that means it, and it
  names the path that was asked for.
- **A skill that is not yours.** A skill of one project belongs to that
  project, so a repository that is not the caller's is refused rather than
  read.
- **A project that is not yours.** A project belongs to the account that
  created it, and a project named by a number that the caller may not reach
  is answered as though it were not there at all - same words, same status.

A conversation that is not yours is answered exactly like one that does not
exist: `404`, with the same words. A caller who may not have it should not be
able to learn that it is there.

The words name the conversation that is not there, and they are said in one
place - the error that means it - so both doors this layer has say the same
sentence about the same fact:

```json
{ "error": { "code": "not_found", "message": "No session is known under \"ses_abc\"" } }
```

The file family is said the same way, and by the same kind of error:

```json
{ "error": { "code": "not_found", "message": "No file is known under \"repo/notes.md\"" } }
```

And so is the projects family - which is the one that used to be said six
different ways in this server:

```json
{ "error": { "code": "not_found", "message": "No project is known under id 5" } }
```
