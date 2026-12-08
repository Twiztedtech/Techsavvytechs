import {useMemo, useRef, useState} from 'react'
import {Link} from 'react-router'
import {ArrowRight, BookOpen} from 'lucide-react'
import {FlipBook, padForCovers, type FlipBookHandle, type FlipPage} from './FlipBook'
import type {ProjectBook, SanityImage} from '../../sanity/types'
import {urlFor} from '../../sanity/image'
import {useSanityQuery} from '../../hooks/useSanityQuery'
import {workArchiveQuery} from '../../sanity/queries'

const SERVICE_LABELS: Record<string, string> = {
  cabling: 'Low-voltage cabling',
  network: 'Network infrastructure',
  'managed-it': 'Managed IT',
  rf: 'RF / cell signal',
}

const BACK_COVER: FlipPage = {kind: 'back', title: 'Need this done at your site?', text: 'Book a site survey and we will scope your cabling, network or coverage project.'}

// Pages are 3:4; Sanity crops to the editor's hotspot.
const pageImage = (image?: SanityImage) => (image?.asset ? urlFor(image).width(900).height(1200).fit('crop').url() : undefined)

function projectMeta(book: ProjectBook) {
  const month = book.completedAt ? new Intl.DateTimeFormat('en-US', {month: 'short', year: 'numeric', timeZone: 'UTC'}).format(new Date(book.completedAt)) : ''
  return [book.location, month, book.service ? SERVICE_LABELS[book.service] : ''].filter(Boolean).join(' · ')
}

function photoPages(book: ProjectBook): FlipPage[] {
  return book.pages.flatMap((page) => {
    const image = pageImage(page.image)
    return image ? [{kind: 'photo', image, alt: page.alt || page.caption || book.title, caption: page.caption} as FlipPage] : []
  })
}

/** A single project's flip book, embedded in a blog post. */
export function ProjectFlipBook({book}: {book?: ProjectBook | null}) {
  const pages = useMemo(() => {
    if (!book?.pages?.length) return []
    const meta = projectMeta(book)
    return padForCovers([
      {kind: 'cover', kicker: book.service ? SERVICE_LABELS[book.service] : 'Project record', title: book.title, subtitle: [book.summary, meta].filter(Boolean).join(' — '), image: pageImage(book.coverImage), alt: book.coverImage?.alt},
      ...photoPages(book),
      BACK_COVER,
    ])
  }, [book])
  if (!book || pages.length < 3) return null
  return (
    <figure className="my-12 -mx-6 sm:mx-0">
      <FlipBook pages={pages} label={`${book.title} project photos`} />
    </figure>
  )
}

/** Every project book in one flip book, with a jump index underneath. Shown on the blog page. */
export function WorkArchive() {
  const {data: books} = useSanityQuery<ProjectBook[]>(workArchiveQuery)
  const bookRef = useRef<FlipBookHandle>(null)
  const [view, setView] = useState({index: 0, portrait: false})

  const {pages, starts} = useMemo(() => {
    const list: FlipPage[] = []
    const starts: number[] = []
    const projects = (books || []).filter((book) => book.pages?.length)
    if (!projects.length) return {pages: list, starts}
    list.push({kind: 'cover', kicker: 'TechSavvy // Field record', title: 'Work Archive', subtitle: `${projects.length} project${projects.length === 1 ? '' : 's'} — cabling, network and coverage work, page by page.`, image: pageImage(projects[0].coverImage), alt: projects[0].coverImage?.alt})
    for (const book of projects) {
      starts.push(list.length)
      list.push({kind: 'section', kicker: `Project ${String(starts.length).padStart(2, '0')}`, title: book.title, meta: projectMeta(book), summary: book.summary, image: pageImage(book.coverImage), alt: book.coverImage?.alt})
      list.push(...photoPages(book))
    }
    list.push(BACK_COVER)
    return {pages: padForCovers(list), starts}
  }, [books])

  if (!books?.length || !starts.length) return null
  const projects = books.filter((book) => book.pages?.length)
  // The project whose pages are open (on a two-page spread, the right-hand page counts too).
  const lastVisible = view.index + (view.portrait || view.index === 0 ? 0 : 1)
  const active = starts.reduce((current, start, index) => (lastVisible >= start ? index : current), -1)

  return (
    <section className="mx-auto max-w-7xl px-6 pt-24" aria-labelledby="work-archive-heading">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.3em] text-tech-green"><BookOpen className="h-3.5 w-3.5" aria-hidden /> Work archive</p>
          <h2 id="work-archive-heading" className="mt-3 font-display text-3xl font-extrabold md:text-4xl">Finished work, <span className="text-tech-green">page by page.</span></h2>
        </div>
        <p className="max-w-md text-sm leading-6 text-slate-400">Photos from installs we have completed: drops, racks, terminations and coverage work.</p>
      </div>
      <FlipBook ref={bookRef} pages={pages} label="TechSavvy work archive" onPageChange={(index, portrait) => setView({index, portrait})} />
      <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {projects.map((book, index) => {
          const thumb = book.coverImage?.asset ? urlFor(book.coverImage).width(160).height(160).fit('crop').url() : null
          return (
            <li key={book._id} className={`flex min-w-0 items-center gap-3 rounded-sm border p-3 transition-colors ${index === active ? 'border-tech-green/50 bg-tech-green/5' : 'border-white/10 bg-brand-slate/40'}`}>
              <button type="button" onClick={() => bookRef.current?.turnTo(starts[index])} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label={`Open ${book.title} in the work archive`}>
                {thumb && <img src={thumb} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-sm object-cover" />}
                <span className="min-w-0">
                  <span className="block truncate font-display text-sm font-extrabold text-brand-white">{book.title}</span>
                  <span className="block truncate font-mono text-[9px] uppercase tracking-[0.18em] text-slate-500">{projectMeta(book) || `${book.pages.length} photos`}</span>
                </span>
              </button>
              {book.postSlug && (
                <Link to={`/blog/${book.postSlug}`} className="shrink-0 text-tech-green hover:text-brand-white" aria-label={`Read the write-up for ${book.title}`} title="Read the write-up">
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}
