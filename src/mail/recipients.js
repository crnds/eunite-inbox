/** Who a reply goes to. Replying to your own mail continues to the same people. */
export function replyRecipients(message, self) {
  const others = (list) => [...new Set(list)].filter((a) => a && a !== self);
  if (message.mine) return { to: others(message.to), all: { to: others(message.to), cc: others(message.cc) } };
  const to = others(message.replyTo.length ? message.replyTo : [message.from]);
  return { to, all: { to, cc: others([...message.to, ...message.cc]).filter((a) => !to.includes(a)) } };
}
