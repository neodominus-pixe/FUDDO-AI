import Image from 'next/image'

/* FUDDO-AI brand lockup.

     <Mark/>      the chef-hat-and-plate illustration on a white tile, so its black linework reads on dark pages too.
     <Logo/>      mark + wordmark, the lockup used in navs and the footer.

   The wordmark is real text, not an image, so it inherits the page font and stays selectable and searchable. */

function Mark({ className = '', title }: { className?: string; title?: string }) {
  return <Image src="/brand/mark.png" width={256} height={256} loading="eager" alt={title ?? ''} className={`fuddo-mark ${className}`} />
}

export default function Logo({
  tagline = 'AI Plating Studio',
  size = 40,
  className = '',
}: {
  tagline?: string | null
  size?: number
  className?: string
}) {
  return (
    <span className={`fuddo-logo ${className}`} style={{ '--mark-size': `${size}px` } as React.CSSProperties}>
      <Mark />
      <span className="fuddo-word">
        <b aria-label="FUDDO-AI">
          <span aria-hidden="true">
            FUDD<span className="fuddo-o">O</span>
            <i>-AI</i>
          </span>
        </b>
        {tagline ? <small>{tagline}</small> : null}
      </span>
    </span>
  )
}
