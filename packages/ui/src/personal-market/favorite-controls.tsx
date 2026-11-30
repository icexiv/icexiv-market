import { createMemo, createSignal, For, Show } from 'solid-js'
import { DropdownMenu } from '@kobalte/core/dropdown-menu'
import { RadioGroup } from '@kobalte/core/radio-group'
import {
  cn, DEFAULT_FAVORITE_GROUP, FAVORITE_COLORS, FAVORITE_GROUP_NAME_LIMIT,
  type FavoriteColor, type FavoriteGroupDetails, type PersonalMarketChange,
} from '@xiv-market/shared'
import { Button, buttonVariants } from '../button'
import { Input } from '../input'
import { toastError } from '../toast'
import { PersonalMarketDialog } from './dialog'
import { changePersonalMarket, favoriteGroupIds, favoriteGroups } from './store'

const COLOR_NAME: Record<FavoriteColor, string> = {
  teal: '青绿', blue: '蓝色', violet: '紫色', rose: '玫红', amber: '琥珀',
}
const COLOR_DOT: Record<FavoriteColor, string> = {
  teal: 'bg-teal-600', blue: 'bg-blue-600', violet: 'bg-violet-600', rose: 'bg-rose-600', amber: 'bg-amber-500',
}

const customGroupIds = () => favoriteGroupIds().filter(id => id !== DEFAULT_FAVORITE_GROUP)

export function FavoriteColorDot(props: { color: FavoriteColor | null }) {
  return <Show when={props.color}>{color => <span class={`size-2 shrink-0 rounded-full ${COLOR_DOT[color()]}`} aria-hidden="true" />}</Show>
}

export function FavoriteStar(props: { filled?: boolean; class?: string }) {
  return <svg class={props.class} viewBox="0 0 24 24" fill={props.filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3-5.6-3-5.6 3 1.1-6.3-4.6-4.5 6.3-.9Z" />
  </svg>
}

export function saveFavoriteChange(change: PersonalMarketChange) {
  try {
    changePersonalMarket(change)
    return true
  } catch (error) {
    toastError(error instanceof Error ? error.message : '请稍后重试。', { title: '收藏未保存' })
    return false
  }
}

export function newFavoriteGroupId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return `grp_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`
}

export function FavoriteGroupForm(props: {
  initial?: FavoriteGroupDetails
  onSubmit: (details: FavoriteGroupDetails) => void
  onCancel: () => void
  submitLabel: string
}) {
  const [name, setName] = createSignal(props.initial?.name ?? '')
  const [color, setColor] = createSignal<FavoriteColor | null>(props.initial?.color ?? null)
  return (
    <form class="space-y-4" onSubmit={event => {
      event.preventDefault()
      if (name().trim()) props.onSubmit({ name: name().trim(), color: color() })
    }}>
      <label class="block space-y-1.5 text-sm">
        <span class="font-medium">分组名称</span>
        <Input value={name()} onInput={event => setName(event.currentTarget.value)} maxlength={FAVORITE_GROUP_NAME_LIMIT} required placeholder="例如：生产材料" />
      </label>
      <RadioGroup value={color() ?? 'none'} onChange={value => setColor(FAVORITE_COLORS.find(key => key === value) ?? null)}>
        <RadioGroup.Label class="mb-1.5 block text-sm font-medium">色标</RadioGroup.Label>
        <div class="flex flex-wrap gap-1.5">
          <For each={[null, ...FAVORITE_COLORS]}>{key =>
            <RadioGroup.Item value={key ?? 'none'} class="relative">
              <RadioGroup.ItemInput />
              <RadioGroup.ItemLabel
                class="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-sm text-muted-foreground hover:bg-accent data-[checked]:border-foreground/50 data-[checked]:bg-accent data-[checked]:font-medium data-[checked]:text-foreground data-[focus-visible]:ring-2 data-[focus-visible]:ring-ring"
              >
                <FavoriteColorDot color={key} />{key ? COLOR_NAME[key] : '无色'}
              </RadioGroup.ItemLabel>
            </RadioGroup.Item>
          }</For>
        </div>
      </RadioGroup>
      <div class="flex justify-end gap-2">
        <Button variant="outline" onClick={props.onCancel}>取消</Button>
        <Button type="submit" disabled={!name().trim()}>{props.submitLabel}</Button>
      </div>
    </form>
  )
}

export function ItemFavoriteSplitButton(props: {
  itemId: number
  name: string
  groupId?: string
  class?: string
  onRemoveFromGroup?: (itemId: number, remove: () => boolean) => void
}) {
  const [creating, setCreating] = createSignal(false)
  const [menuOpen, setMenuOpen] = createSignal(false)
  const isSaved = (id: string) => favoriteGroups()[id]?.itemIds.includes(props.itemId) ?? false
  const savedGroups = createMemo(() => favoriteGroupIds().filter(isSaved))
  const pressed = () => props.groupId !== undefined ? isSaved(props.groupId) : savedGroups().length > 0
  const opensMenu = () => props.groupId === undefined ? savedGroups().length > 1
    : props.groupId === DEFAULT_FAVORITE_GROUP && !pressed() && savedGroups().length > 0
  const starAction = () => {
    if (opensMenu()) return '管理收藏分组'
    const id = props.groupId ?? savedGroups()[0] ?? DEFAULT_FAVORITE_GROUP
    const name = favoriteGroups()[id]?.name
    if (pressed()) return `从「${name}」取消收藏`
    return props.groupId === undefined ? `加入「${name}」` : `恢复到「${name}」`
  }
  let menuButton: HTMLButtonElement | undefined

  function setFavorite(groupId: string, saved: boolean) {
    const save = () => saveFavoriteChange({ type: 'set-favorite', groupId, itemId: props.itemId, saved })
    if (!saved && groupId === props.groupId && isSaved(groupId) && props.onRemoveFromGroup) {
      props.onRemoveFromGroup(props.itemId, save)
    } else save()
  }

  function activateStar() {
    if (opensMenu()) setMenuOpen(true)
    else if (props.groupId !== undefined) setFavorite(props.groupId, !pressed())
    else saveFavoriteChange({ type: 'toggle-quick-favorite', itemId: props.itemId })
  }

  return (
    <div data-favorite-control class={cn('inline-flex h-7.5 shrink-0 items-center divide-x rounded-md border bg-background', props.class)}>
      <Button variant="ghost" size="icon"
        class={`h-full w-7 cursor-pointer rounded-r-none focus-visible:z-10 focus-visible:ring-inset ${pressed() ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
        aria-label={`收藏「${props.name}」`}
        aria-pressed={pressed()}
        aria-haspopup={opensMenu() ? 'menu' : undefined}
        aria-expanded={opensMenu() ? menuOpen() : undefined}
        title={starAction()}
        onClick={activateStar}
      >
        <FavoriteStar filled={pressed()} class="size-3.5" />
      </Button>
      <DropdownMenu open={menuOpen()} onOpenChange={setMenuOpen} modal={false} gutter={4} placement="bottom-start">
        <DropdownMenu.Trigger
          ref={menuButton}
          class={buttonVariants({ variant: 'ghost', size: 'icon', class: 'h-full w-6 cursor-pointer rounded-l-none text-muted-foreground focus-visible:z-10 focus-visible:ring-inset' })}
          aria-label={`选择「${props.name}」的收藏分组`}
          title="选择收藏分组"
        >
          <svg class="size-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            data-favorite-control
            class="z-50 max-h-[min(20rem,var(--kb-popper-content-available-height))] w-52 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-none"
            onCloseAutoFocus={event => { if (creating()) event.preventDefault() }}
          >
            <For each={customGroupIds()}>{id => {
              const group = () => favoriteGroups()[id]!
              return (
                <DropdownMenu.CheckboxItem
                  checked={isSaved(id)}
                  onChange={saved => setFavorite(id, saved)}
                  closeOnSelect={false}
                  textValue={group().name}
                  class="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent"
                >
                  <span class="grid size-4 shrink-0 place-items-center">
                    <DropdownMenu.ItemIndicator>
                      <svg class="size-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
                    </DropdownMenu.ItemIndicator>
                  </span>
                  <FavoriteColorDot color={group().color} />
                  <DropdownMenu.ItemLabel class="min-w-0 truncate">{group().name}</DropdownMenu.ItemLabel>
                </DropdownMenu.CheckboxItem>
              )
            }}</For>
            <Show when={customGroupIds().length}><DropdownMenu.Separator class="my-1 border-t" /></Show>
            <DropdownMenu.Item class="flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-accent"
              onSelect={() => setCreating(true)}>
              <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              <DropdownMenu.ItemLabel>新建分组并收藏</DropdownMenu.ItemLabel>
            </DropdownMenu.Item>
            <Show when={props.groupId === undefined && opensMenu()}>
              <DropdownMenu.Item class="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm text-destructive outline-none data-[highlighted]:bg-accent"
                onSelect={() => saveFavoriteChange({ type: 'clear-item-favorites', itemId: props.itemId })}>
                <svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
                <DropdownMenu.ItemLabel>取消全部收藏</DropdownMenu.ItemLabel>
              </DropdownMenu.Item>
            </Show>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu>
      <Show when={creating()}>
        <PersonalMarketDialog open={creating()} onClose={() => setCreating(false)} returnFocus={() => menuButton}
          title="新建收藏分组" description={`新建分组并收藏「${props.name}」。`}
        >
          <FavoriteGroupForm submitLabel="创建并收藏" onCancel={() => setCreating(false)} onSubmit={details => {
            if (saveFavoriteChange({ type: 'create-group', groupId: newFavoriteGroupId(), details, itemId: props.itemId })) {
              setCreating(false)
            }
          }} />
        </PersonalMarketDialog>
      </Show>
    </div>
  )
}
