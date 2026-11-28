import { fetchWrapper } from './fetchWrapper'
import { API_BASE_URL } from '@/config'
import type { BrowseDirectoryResponse } from '@opencode-manager/shared/types'
import { BFF_FILES_ENDPOINT } from './files'

/**
 * The folders a person may open.
 *
 * The client asks the layer, like everything else: the folder picker is part
 * of the file family, and the answer comes back in the layer's shape - the
 * folder under the name of what it is.
 */
export async function browseDirectory(path?: string): Promise<BrowseDirectoryResponse> {
  const body = await fetchWrapper<{ browse: BrowseDirectoryResponse }>(
    `${API_BASE_URL}${BFF_FILES_ENDPOINT}/browse`,
    {
      params: { path },
    },
  )
  return body.browse
}
