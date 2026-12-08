// page-flip ships without type definitions; these cover the parts the blog flip book uses.
declare module 'page-flip' {
  type Corner = 'top' | 'bottom'
  export type FlipSetting = {
    width: number
    height: number
    size?: 'fixed' | 'stretch'
    minWidth?: number
    maxWidth?: number
    minHeight?: number
    maxHeight?: number
    showCover?: boolean
    usePortrait?: boolean
    mobileScrollSupport?: boolean
    maxShadowOpacity?: number
    flippingTime?: number
    showPageCorners?: boolean
    drawShadow?: boolean
    startPage?: number
    disableFlipByClick?: boolean
    useMouseEvents?: boolean
  }
  export class PageFlip {
    constructor(element: HTMLElement, settings: FlipSetting)
    loadFromHTML(items: HTMLElement[] | NodeListOf<HTMLElement>): void
    on(event: 'flip' | 'init' | 'update' | 'changeOrientation' | 'changeState', callback: (event: {data: unknown}) => void): this
    flip(pageIndex: number, corner?: Corner): void
    flipNext(corner?: Corner): void
    flipPrev(corner?: Corner): void
    turnToPage(pageIndex: number): void
    getCurrentPageIndex(): number
    getPageCount(): number
    getOrientation(): 'portrait' | 'landscape'
    update(): void
    destroy(): void
  }
}
