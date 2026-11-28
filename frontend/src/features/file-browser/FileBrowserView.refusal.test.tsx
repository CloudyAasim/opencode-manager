import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import '@testing-library/jest-dom'
import { FileBrowser } from './FileBrowserView'

/**
 * What the page says when the layer says no.
 *
 * The file page asked the layer for the workspace root, was refused, and said
 * "this directory is empty" - a different sentence, and a false one: the
 * directory was not empty, the request was refused. The refusal itself used
 * to be the client's own words ("Bad Request"), which say nothing about which
 * path was refused.
 *
 * So: the layer's sentence on screen, and no claim of emptiness while the
 * listing never arrived.
 */
const REFUSAL = 'No file is known under "workspace"'

function createWrapper() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('文件浏览器被拒绝的时候', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: { code: 'not_found', message: REFUSAL } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('说的是这一层的话', async () => {
    render(<FileBrowser basePath="" />, { wrapper: createWrapper() })

    await waitFor(() => expect(screen.getByText(REFUSAL)).toBeInTheDocument())
  })

  it('不说「空」', async () => {
    render(<FileBrowser basePath="" />, { wrapper: createWrapper() })

    await waitFor(() => expect(screen.getByText(REFUSAL)).toBeInTheDocument())
    expect(screen.queryByText('No files in this directory')).not.toBeInTheDocument()
    expect(screen.queryByText('This directory is empty.')).not.toBeInTheDocument()
  })

  it('不说那句自己的话', async () => {
    render(<FileBrowser basePath="" />, { wrapper: createWrapper() })

    await waitFor(() => expect(screen.getByText(REFUSAL)).toBeInTheDocument())
    expect(screen.queryByText(/Bad Request/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/Failed to load files/i)).not.toBeInTheDocument()
  })
})
