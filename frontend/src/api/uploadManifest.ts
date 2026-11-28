/**
 * The files, and the names they were uploaded under.
 *
 * A folder upload does not carry the folder's shape in the file names - the
 * browser hands every file its own name, and the folder it came from is
 * gone - so the names are written down beside them, in a manifest the
 * server reads. Without it a folder of commands would land as a pile of
 * files with no folder to go in.
 */
export function appendFilesWithManifest(formData: FormData, files: File[]): void {
  const fileManifest: Array<{ fieldName: string; relativePath: string }> = []

  files.forEach((file, index) => {
    const fieldName = `file${index}`
    const relativePath = file.webkitRelativePath || file.name
    fileManifest.push({ fieldName, relativePath })
    formData.append(fieldName, file)
  })

  formData.append('fileManifest', JSON.stringify(fileManifest))
}
