import fs from 'node:fs'

function edit(file, replacements) {
  let text = fs.readFileSync(file, 'utf8')
  for (const [from, to] of replacements) text = text.split(from).join(to)
  fs.writeFileSync(file, text)
}

edit('src/components/BookCard.tsx', [["<span>{item.author || '未知作者'}</span>", '']])
edit('src/components/PublicBookCard.tsx', [["item.author || '未知作者'", 'item.author']])
edit('src/pages/Admin.tsx', [["{item.author || '未知作者'}", '{item.author}']])
edit('src/pages/PublicDetail.tsx', [["item.author || '未知作者'", 'item.author']])

console.log('unknown-author placeholders removed')
