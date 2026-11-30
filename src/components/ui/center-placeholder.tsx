import type { ReactNode } from "react"

/** A message centred in a pane: the tools' and the workspace's empty, loading and error states. */
function CenterPlaceholder({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 w-full flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
      {children}
    </div>
  )
}

export { CenterPlaceholder }
