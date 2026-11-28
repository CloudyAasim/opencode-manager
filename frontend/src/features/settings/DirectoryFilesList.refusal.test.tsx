import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, it, expect, vi } from 'vitest'
import { CommandsEditor } from './CommandsEditor'
import { AgentsEditor } from './AgentsEditor'
import { DirectoryFilesList } from './DirectoryFilesList'

vi.mock('@/api/directory-files', () => ({
  getDirectoryFile: vi.fn().mockResolvedValue({ content: '# file' }),
  updateDirectoryFile: vi.fn().mockResolvedValue(undefined),
  deleteDirectoryFile: vi.fn().mockResolvedValue(undefined),
}))

/**
 * A refused listing is not an empty listing.
 *
 * The client used to read a refusal as an empty array, so the section said
 * "no commands configured" and the count in the header quietly got smaller -
 * a person walked away believing there were fewer things than there are.
 *
 * So the refusal is on screen, in the layer's own words, and the empty
 * claim is only ever made about a listing that really was empty.
 */
const REFUSAL = 'No file is known under ".config/opencode/commands"'

function withQueryClient(node: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>{node}</QueryClientProvider>)
}

describe('the refused listing', () => {
  it('says what the layer said, where the files would have been', () => {
    withQueryClient(
      <DirectoryFilesList kind="commands" files={[]} error={new Error(REFUSAL)} />,
    )

    expect(screen.getByText(REFUSAL)).toBeInTheDocument()
  })

  it('does not say the directory is empty', () => {
    withQueryClient(
      <DirectoryFilesList kind="commands" files={[]} error={new Error(REFUSAL)} />,
    )

    expect(screen.queryByText('File')).not.toBeInTheDocument()
  })

  it('does not claim that no commands are configured', () => {
    withQueryClient(
      <CommandsEditor
        commands={{}}
        directoryCommands={[]}
        directoryFilesError={new Error(REFUSAL)}
        onChange={() => {}}
      />,
    )

    expect(screen.getByText(REFUSAL)).toBeInTheDocument()
    expect(screen.queryByText('No commands configured')).not.toBeInTheDocument()
  })

  it('does not claim that no agents are configured', () => {
    withQueryClient(
      <AgentsEditor
        agents={{}}
        directoryAgents={[]}
        directoryFilesError={new Error(REFUSAL)}
        onChange={() => {}}
      />,
    )

    expect(screen.getByText(REFUSAL)).toBeInTheDocument()
    expect(screen.queryByText('No agents configured')).not.toBeInTheDocument()
  })

  it('still says the empty thing when the listing really was empty', () => {
    withQueryClient(<CommandsEditor commands={{}} directoryCommands={[]} onChange={() => {}} />)

    expect(screen.getByText('No commands configured')).toBeInTheDocument()
  })
})
