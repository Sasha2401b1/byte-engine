document.querySelector('#print').onclick = () => print()
function highlight(pre, text) {
  pre.replaceChildren()
  text.split('\n').forEach((line, i) => {
    const n = document.createElement('i')
    n.textContent = String(i + 1).padStart(3) + '  '
    pre.append(n)
    line
      .split(
        /(\b(?:if|then|else|elif|for|in|while|def|function|return|class|static|void|int|let|const|print|public|import|from|include|using|new|true|false|String|cout|cin|\d+)\b)/g,
      )
      .forEach((v, j) => {
        if (j % 2) {
          const s = document.createElement('span')
          s.textContent = v
          pre.append(s)
        } else pre.append(v)
      })
    pre.append('\n')
  })
}
for (const pre of document.querySelectorAll('.code')) highlight(pre, pre.textContent)
for (const box of document.querySelectorAll('.program')) {
  const select = box.querySelector('select'),
    areas = box.querySelectorAll('textarea')
  const draw = () =>
    areas.forEach((area, i) => {
      area.hidden = i !== +select.value
      if (!area.hidden) highlight(box.querySelector('pre'), area.value)
    })
  select.onchange = draw
  areas.forEach((area) => {
    area.oninput = draw
    area.onkeydown = (e) => {
      if (e.key === 'Tab' && !e.shiftKey) {
        e.preventDefault()
        area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end')
        draw()
      }
    }
  })
  draw()
}
for (const img of document.images) img.onclick = () => img.classList.toggle('large')
