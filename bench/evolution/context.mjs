export function contextWarning(stream) {
  let complete = false;
  for (const line of stream.split('\n').filter(Boolean)) {
    let event;
    try { event = JSON.parse(line); } catch { return null; }
    if (event?.type === 'turn.completed') complete = true;
    const message = event?.type === 'item.completed' && event.item?.type === 'error'
      ? event.item.message : event?.type === 'error' ? event.message : null;
    if (typeof message === 'string' && /exceeded skills context budget/i.test(message)) return true;
  }
  return complete ? false : null;
}
