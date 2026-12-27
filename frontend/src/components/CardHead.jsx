import Icon from './Icon.jsx'

// Card title that opens the matching detail page. Without `onOpen` it is a plain heading.
export default function CardHead({ title, meta, onOpen }) {
  const content = <>
    <span className="card-head-title">{title}</span>
    {meta && <span className="card-head-meta">{meta}</span>}
  </>
  return <h2 className="card-head">
    {onOpen ? <button type="button" onClick={onOpen}>{content}<Icon name="chevronRight" /></button> : content}
  </h2>
}
