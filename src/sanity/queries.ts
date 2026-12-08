import {defineQuery} from 'groq'

// A project book's flip book pages; shared by the Work Archive and posts that embed one.
const projectBookProjection = `
  _id,
  title,
  "slug": slug.current,
  service,
  location,
  completedAt,
  summary,
  coverImage{asset, alt, crop, hotspot},
  "pages": pages[defined(image.asset)]{_key, alt, caption, "image": image{asset, crop, hotspot}},
  "postSlug": relatedPost->slug.current
`

const postCardProjection = `
  _id,
  title,
  "slug": slug.current,
  excerpt,
  publishedAt,
  featured,
  mainImage{asset, alt, crop, hotspot},
  "videoUrl": mainVideo.asset->url,
  author->{name, role, image{asset, alt, crop, hotspot}},
  "categories": categories[]->{title, "slug": slug.current},
  "readingTime": round(length(pt::text(body)) / 1200) + 1
`

export const postsQuery = defineQuery(`
  *[_type == "post" && defined(slug.current) && defined(publishedAt) && publishedAt <= now()]
    | order(featured desc, publishedAt desc) {
      ${postCardProjection}
    }
`)

export const approvedCommentsQuery = defineQuery(`
  *[_type == "comment" && post._ref == $postId && approved == true] | order(createdAt asc) {
    _id, name, comment, createdAt
  }
`)

export const approvedTestimonialsQuery = defineQuery(`
  *[_type == "testimonial" && approved == true] | order(featured desc, createdAt desc) {
    _id, name, company, role, rating, quote, service, createdAt,
    photo{asset, alt, crop, hotspot}
  }
`)

export const postBySlugQuery = defineQuery(`
  *[_type == "post" && slug.current == $slug && defined(publishedAt) && publishedAt <= now()][0] {
    ${postCardProjection},
    _updatedAt,
    body[]{
      ...,
      _type == "image" => {asset, alt, caption, crop, hotspot},
      _type == "flipBook" => {_key, _type, "book": book->{${projectBookProjection}}}
    },
    "seo": {
      "title": coalesce(seo.title, title),
      "description": coalesce(seo.description, excerpt),
      "image": coalesce(seo.image, mainImage),
      "noIndex": seo.noIndex == true
    }
  }
`)

export const workArchiveQuery = defineQuery(`
  *[_type == "projectBook" && showInArchive != false && defined(slug.current) && count(pages) > 0]
    | order(coalesce(completedAt, _createdAt) desc) {
      ${projectBookProjection}
    }
`)
