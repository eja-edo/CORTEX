/** Where a lesson is: a room as written, or a link the teacher pasted. Only an https address becomes a link. */
export function Place({ value }: { value: string }) {
  return /^https:\/\/\S+$/.test(value)
    ? <a href={value} target="_blank" rel="noopener noreferrer" className="font-semibold break-all text-accent hover:underline">Vào học trực tuyến</a>
    : <span className="[overflow-wrap:anywhere]">{value}</span>
}
