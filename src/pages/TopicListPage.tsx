import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { Tag } from '../../shared/types'
import { useSpace } from '@/lib/space'
import { useDocumentTitle } from '@/lib/title'
import { Composer, type ComposerInput } from '@/components/Composer'
import { ModelPicker, type ModelSelection } from '@/components/ModelPicker'
import { TagPicker } from '@/components/TagPicker'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTopics } from '@/components/TopicSidebar'

export default function TopicListPage() {
  const space = useSpace()
  const navigate = useNavigate()
  useDocumentTitle(space.title)
  const { reload } = useTopics()
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tags, setTags] = useState<string[]>([])
  const [knownTags, setKnownTags] = useState<Tag[]>([])
  // null は既定のモデル。覚えておかず、この画面に来るたびに既定から始める。
  const [model, setModel] = useState<ModelSelection | null>(null)
  const [modelOpen, setModelOpen] = useState(false)

  useEffect(() => {
    // 読めなくても始められる。板が空なら新しく打てばよい
    space.api.listTags().then(setKnownTags, () => {})
  }, [space.api])

  async function start(input: ComposerInput) {
    if (starting) return
    setStarting(true)
    setError(null)
    try {
      const topic = await space.api.createTopic({
        tags,
        ...(model ? { engine: model.engine, model: model.model, effort: model.effort ?? null } : {}),
      })
      reload()
      navigate(space.href(topic.slug), { state: { draft: input } })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '始められませんでした')
      setStarting(false)
      throw cause
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-3">
      <div className="flex flex-1 flex-col items-center justify-center gap-8 py-10">
        <h2 className="px-4 text-center text-2xl font-medium tracking-tight">{space.greeting}</h2>
        <div className="w-full">
          <Composer
            placement="inline"
            placeholder="話しかけてみて"
            disabled={starting}
            keepOnFailure
            onSend={start}
          />
          <div className="mt-2 flex flex-wrap items-start gap-1.5 px-1">
            <button
              type="button"
              disabled={starting}
              onClick={() => setModelOpen(true)}
              className="text-muted-foreground hover:bg-accent inline-flex h-7 max-w-full items-center rounded-full border border-dashed border-foreground/25 px-2.5 text-[12px] disabled:opacity-50"
            >
              <span className="truncate">{model?.label ?? 'いつものモデル'}</span>
            </button>
            <TagPicker
              value={tags}
              known={knownTags}
              tagHref={space.tagHref}
              disabled={starting}
              onChange={setTags}
            />
          </div>
        </div>
        {error && <p className="text-destructive text-center text-sm">{error}</p>}
      </div>

      <Dialog open={modelOpen} onOpenChange={setModelOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>この会話で使うモデル</DialogTitle>
            <DialogDescription>始めてからでも、上の名前の下から変えれるよ。</DialogDescription>
          </DialogHeader>
          <ModelPicker
            value={model}
            onChange={(next, { keepOpen }) => {
              setModel(next)
              if (!keepOpen) setModelOpen(false)
            }}
          />
        </DialogContent>
      </Dialog>
    </main>
  )
}
