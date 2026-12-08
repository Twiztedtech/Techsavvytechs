import {defineArrayMember, defineField, defineType} from 'sanity'

// A flip book of photos from one finished job. Shown in the Work Archive on
// the blog page, and inside any post that embeds it with a "Flip book" block.
export const projectBook = defineType({
  name: 'projectBook',
  title: 'Project book',
  type: 'document',
  fields: [
    defineField({name: 'title', title: 'Project title', type: 'string', validation: (rule) => rule.required().max(80)}),
    defineField({
      name: 'slug',
      title: 'Slug',
      type: 'slug',
      options: {source: 'title', maxLength: 96},
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'service',
      title: 'Service',
      type: 'string',
      options: {
        list: [
          {title: 'Low-voltage cabling', value: 'cabling'},
          {title: 'Network infrastructure', value: 'network'},
          {title: 'Managed IT', value: 'managed-it'},
          {title: 'RF / cell signal', value: 'rf'},
        ],
      },
    }),
    defineField({
      name: 'location',
      title: 'Location',
      type: 'string',
      description: 'City and state only (e.g. "Concord, CA"). Never a street address.',
      validation: (rule) =>
        rule.max(60).custom((value?: string) => !value || !/\d/.test(value) || 'Use the city and state only, without a street address.'),
    }),
    defineField({name: 'completedAt', title: 'Completed', type: 'date'}),
    defineField({
      name: 'summary',
      title: 'Summary',
      type: 'text',
      rows: 3,
      description: 'One or two sentences shown on the project\'s title page.',
      validation: (rule) => rule.max(280),
    }),
    defineField({
      name: 'coverImage',
      title: 'Cover photo',
      type: 'image',
      options: {hotspot: true},
      fields: [defineField({name: 'alt', title: 'Alternative text', type: 'string', validation: (rule) => rule.required()})],
      validation: (rule) => rule.required(),
    }),
    defineField({
      name: 'pages',
      title: 'Pages',
      description: 'One photo per page, in order. Check each photo for addresses, badges, screens or anything the customer would not want public.',
      type: 'array',
      validation: (rule) => rule.required().min(1).max(60),
      of: [
        defineArrayMember({
          name: 'bookPage',
          title: 'Page',
          type: 'object',
          fields: [
            defineField({
              name: 'image',
              title: 'Photo',
              type: 'image',
              options: {hotspot: true},
              validation: (rule) => rule.required(),
            }),
            defineField({name: 'alt', title: 'Alternative text', type: 'string', validation: (rule) => rule.required()}),
            defineField({name: 'caption', title: 'Caption', type: 'string', description: 'e.g. "Rack dressed and labeled"', validation: (rule) => rule.max(120)}),
          ],
          preview: {select: {title: 'caption', subtitle: 'alt', media: 'image'}},
        }),
      ],
    }),
    defineField({
      name: 'showInArchive',
      title: 'Show in the Work Archive',
      type: 'boolean',
      initialValue: true,
      description: 'Turn off to use this book only inside a blog post.',
    }),
    defineField({
      name: 'relatedPost',
      title: 'Write-up (optional)',
      type: 'reference',
      to: [{type: 'post'}],
      description: 'Adds a "Read the write-up" link under this project in the Work Archive.',
    }),
  ],
  orderings: [{title: 'Newest first', name: 'completedAtDesc', by: [{field: 'completedAt', direction: 'desc'}]}],
  preview: {
    select: {title: 'title', location: 'location', pages: 'pages', media: 'coverImage'},
    prepare: ({title, location, pages, media}) => ({
      title,
      subtitle: [location, `${Array.isArray(pages) ? pages.length : 0} pages`].filter(Boolean).join(' · '),
      media,
    }),
  },
})
