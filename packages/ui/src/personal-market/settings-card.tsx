import { createSignal, onCleanup, Show } from 'solid-js'
import { parsePersonalMarket, type PersonalMarketData } from '@xiv-market/shared'
import { Button } from '../button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../card'
import { toastError } from '../toast'
import { PersonalMarketDialog } from './dialog'
import { exportPersonalMarket, personalMarketReadable, restorePersonalMarket } from './store'

export function PersonalMarketSettings() {
  const [backup, setBackup] = createSignal<PersonalMarketData>()
  const [status, setStatus] = createSignal('')
  let picker!: HTMLInputElement
  let importButton: HTMLButtonElement | undefined
  let active = true
  onCleanup(() => { active = false })

  function download() {
    try {
      const url = URL.createObjectURL(new Blob([exportPersonalMarket()], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'xiv-market-personal-data.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      toastError('无法读取此浏览器中的个人数据。', { title: '导出失败' })
    }
  }

  async function read(file: File | undefined) {
    if (!file) return
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('备份文件过大')
      const data = parsePersonalMarket(await file.text())
      if (active) setBackup(data)
    } catch {
      if (active) toastError('请选择本站导出的有效 JSON 备份（不超过 5 MB）。现有数据未修改。', { title: '导入失败' })
    }
  }

  function restore(favoritesOnly: boolean) {
    const data = backup()
    if (!data) return
    try {
      restorePersonalMarket(data, favoritesOnly)
      setBackup(undefined)
      setStatus(favoritesOnly ? '已恢复收藏，浏览记录未修改。' : '已恢复收藏和最近浏览。')
    } catch (error) {
      toastError(error instanceof Error ? error.message : '请稍后重试。', { title: '恢复失败' })
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>个人市场数据</CardTitle>
        <CardDescription>收藏和最近浏览保存在当前浏览器，不会自动跨设备同步。备份文件包含这两类数据。</CardDescription>
      </CardHeader>
      <CardContent>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" disabled={!personalMarketReadable()} onClick={download}>导出 JSON</Button>
          <Button ref={importButton} variant="outline" onClick={() => { setStatus(''); picker.click() }}>导入备份</Button>
          <input ref={picker} type="file" accept=".json,application/json" hidden onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            void read(file)
          }} />
        </div>
        <Show when={!personalMarketReadable()}>
          <p class="mt-3 text-sm text-muted-foreground">当前个人数据无法读取；如有备份，可尝试恢复全部。</p>
        </Show>
        <p role="status" class={status() ? 'mt-3 text-sm text-muted-foreground' : 'sr-only'}>{status()}</p>
      </CardContent>
      <PersonalMarketDialog open={backup() !== undefined} onClose={() => setBackup(undefined)}
        returnFocus={() => importButton} title="恢复个人市场数据"
        description="恢复会替换所选的本地数据，不会合并。若要保留当前数据，请先导出备份。"
      >
        <div class="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => setBackup(undefined)}>取消</Button>
          <Button variant="outline" disabled={!personalMarketReadable()} onClick={() => restore(true)}>只恢复收藏</Button>
          <Button onClick={() => restore(false)}>恢复全部</Button>
        </div>
      </PersonalMarketDialog>
    </Card>
  )
}
