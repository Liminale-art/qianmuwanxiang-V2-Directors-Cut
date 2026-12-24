// Shelf cards only. Collection ownership, current metadata resolution, sorting and cover loading stay with the caller.
export function renderCoreadLibraryBookView(book, viewMode, collectionId, {htmlEscape, readerCoverPlaceholder, tagColor = () => ''}) {
  const tags = Array.isArray(book.tags) ? book.tags.slice(0, 12) : [];
  // 标签：列表里写出名字，封面视图只点几个色点（名字在 title 里）。
  const tagLine = viewMode === 'list'
    ? (tags.length ? `<span class="sd-reader-row-tags">${tags.map((tag) => `<em style="--tag:${htmlEscape(tagColor(tag))}">${htmlEscape(tag)}</em>`).join('')}</span>` : '')
    : (tags.length ? `<span class="sd-reader-card-tags" title="${htmlEscape(tags.join(' · '))}">${tags.slice(0, 5).map((tag) => `<i style="--tag:${htmlEscape(tagColor(tag))}"></i>`).join('')}</span>` : '');
  const prog = Math.max(0, Math.min(100, book.progress || 0));
  const bookStat = book.mode === 'comic' ? `${book.pageCount || book.chapterCount || 0}页 · 漫画` : `${book.chapterCount || 0}章 · ${(book.charCount || 0).toLocaleString()}字`;
  if (viewMode === 'list') {
    return `
      <div class="sd-reader-row" data-book="${htmlEscape(book.id)}">
        <input type="checkbox" class="sd-reader-book-check" data-book="${htmlEscape(book.id)}" aria-label="选择《${htmlEscape(book.title)}》" hidden>
        <div class="sd-reader-row-main">
          <span class="sd-reader-row-title" title="${htmlEscape(book.title)}">${htmlEscape(book.title)}</span>
          <span class="sd-reader-row-sub">${book.author ? htmlEscape(book.author) + ' · ' : ''}${bookStat}</span>
          ${tagLine}
        </div>
        <span class="sd-reader-row-prog">${prog}%</span>
        <button class="sd-reader-card-edit" data-book="${htmlEscape(book.id)}" title="编辑书籍信息"><i class="fa-solid fa-pen"></i></button>
        ${collectionId ? `<button class="sd-reader-collection-remove-book" data-book="${htmlEscape(book.id)}" title="移出当前合集"><i class="fa-solid fa-folder-minus"></i></button>` : ''}
        <button class="sd-reader-card-del" data-book="${htmlEscape(book.id)}" title="删除"><i class="fa-solid fa-trash"></i></button>
      </div>`;
  }
  const coverInner = book.hasCover
    ? `<img class="sd-reader-cover-img" data-cover="${htmlEscape(book.id)}" alt="${htmlEscape(book.title)}" loading="lazy">${readerCoverPlaceholder(book.title, book.author)}`
    : readerCoverPlaceholder(book.title, book.author);
  return `
    <div class="sd-reader-card" data-book="${htmlEscape(book.id)}">
      <input type="checkbox" class="sd-reader-book-check" data-book="${htmlEscape(book.id)}" aria-label="选择《${htmlEscape(book.title)}》" hidden>
      <div class="sd-reader-card-cover">${coverInner}
        <div class="sd-reader-prog"><span>${prog}%</span></div>
      </div>
      <div class="sd-reader-card-meta${collectionId ? ' sd-reader-card-meta-tools' : ''}">
        <div class="sd-reader-card-title" title="${htmlEscape(book.title)}">${htmlEscape(book.title)}</div>
        ${book.author ? `<div class="sd-reader-card-author" title="${htmlEscape(book.author)}">${htmlEscape(book.author)}</div>` : ''}
        <div class="sd-reader-card-sub">${bookStat}${tagLine}</div>
        <div class="sd-reader-card-grid-tools">
          <button class="sd-reader-card-edit" data-book="${htmlEscape(book.id)}" title="编辑书籍信息"><i class="fa-solid fa-pen"></i></button>
          ${collectionId ? `<button class="sd-reader-collection-remove-book" data-book="${htmlEscape(book.id)}" title="移出当前合集"><i class="fa-solid fa-folder-minus"></i></button>` : ''}
          <button class="sd-reader-card-del" data-book="${htmlEscape(book.id)}" title="删除"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    </div>`;
}

export function renderCoreadLibraryCollectionView(collection, books, viewMode, htmlEscape) {
  const searchText = [collection.name, ...books.flatMap((book) => [book.title || '', book.author || ''])].join(' ').toLowerCase();
  if (viewMode === 'list') {
    return `
      <div class="sd-reader-collection-row" data-collection="${htmlEscape(collection.id)}" data-search="${htmlEscape(searchText)}">
        <input type="checkbox" class="sd-reader-collection-check" data-collection="${htmlEscape(collection.id)}" aria-label="选择合集「${htmlEscape(collection.name)}」" hidden>
        <span class="sd-reader-collection-row-icon"><i class="fa-solid fa-folder"></i></span>
        <div class="sd-reader-row-main">
          <span class="sd-reader-row-title" title="${htmlEscape(collection.name)}">${htmlEscape(collection.name)}</span>
          <span class="sd-reader-row-sub">${books.length} 本书</span>
        </div>
        <button class="sd-reader-collection-edit" data-collection="${htmlEscape(collection.id)}" title="重命名合集"><i class="fa-solid fa-pen"></i></button>
        <button class="sd-reader-collection-dissolve" data-collection="${htmlEscape(collection.id)}" title="删除合集（保留书籍）" aria-label="删除合集（保留书籍）"><i class="fa-solid fa-trash"></i></button>
        <i class="fa-solid fa-chevron-right sd-reader-collection-enter"></i>
      </div>`;
  }
  const tiles = Array.from({ length: 4 }, (_, index) => {
    const book = books[index];
    if (!book) return '<span class="sd-reader-collection-tile sd-reader-collection-tile-empty"></span>';
    return `<span class="sd-reader-collection-tile">${book.hasCover ? `<img class="sd-reader-cover-img" data-cover="${htmlEscape(book.id)}" alt="" loading="lazy">` : ''}<span class="sd-reader-collection-tile-ph">${htmlEscape(book.title || '书')}</span></span>`;
  }).join('');
  return `
    <div class="sd-reader-collection-card" data-collection="${htmlEscape(collection.id)}" data-search="${htmlEscape(searchText)}">
      <input type="checkbox" class="sd-reader-collection-check" data-collection="${htmlEscape(collection.id)}" aria-label="选择合集「${htmlEscape(collection.name)}」" hidden>
      <div class="sd-reader-card-cover sd-reader-collection-cover">${tiles}</div>
      <div class="sd-reader-card-meta sd-reader-collection-meta">
        <div class="sd-reader-card-title" title="${htmlEscape(collection.name)}">${htmlEscape(collection.name)}</div>
        <div class="sd-reader-card-sub">${books.length} 本书</div>
        <div class="sd-reader-card-grid-tools">
          <button class="sd-reader-collection-edit sd-reader-collection-tool" data-collection="${htmlEscape(collection.id)}" title="重命名合集"><i class="fa-solid fa-pen"></i></button>
          <button class="sd-reader-collection-dissolve sd-reader-collection-tool" data-collection="${htmlEscape(collection.id)}" title="删除合集（保留书籍）" aria-label="删除合集（保留书籍）"><i class="fa-solid fa-trash"></i></button>
        </div>
      </div>
    </div>`;
}

/** 系列：封面视图是一叠（牌由 qianmu-reader-series-stack.js 画），列表视图是一行。series: { key, name, books, labels } */
export function renderCoreadLibrarySeriesView(series, viewMode, htmlEscape) {
  const { key, name, books } = series, at = `data-series="${htmlEscape(key)}"`;
  const checks = `<input type="checkbox" class="sd-reader-series-check" aria-label="选择系列「${htmlEscape(name)}」" hidden>
        <span hidden>${books.map((book) => `<input type="checkbox" class="sd-reader-book-check" data-book="${htmlEscape(book.id)}" tabindex="-1" hidden>`).join('')}</span>`;
  if (viewMode === 'list') {
    return `
      <div class="sd-reader-collection-row sd-reader-series-row" ${at}>
        ${checks}
        <span class="sd-reader-collection-row-icon"><i class="fa-solid fa-layer-group"></i></span>
        <div class="sd-reader-row-main">
          <span class="sd-reader-row-title" title="${htmlEscape(name)}">${htmlEscape(name)}</span>
          <span class="sd-reader-row-sub">${books.length} 本</span>
        </div>
        <i class="fa-solid fa-chevron-right sd-reader-collection-enter"></i>
      </div>`;
  }
  return `
    <div class="sd-reader-series-card" ${at}>
      ${checks}
      <div class="sd-reader-stack">
        <button type="button" class="sd-reader-stack-arrow is-prev" data-step="-1" aria-label="上一本"><i class="fa-solid fa-chevron-left"></i></button>
        <button type="button" class="sd-reader-stack-arrow is-next" data-step="1" aria-label="下一本"><i class="fa-solid fa-chevron-right"></i></button>
      </div>
      <div class="sd-reader-card-meta">
        <div class="sd-reader-card-title" title="${htmlEscape(name)}">${htmlEscape(name)}</div>
        <div class="sd-reader-card-sub"><span class="sd-reader-series-label"></span> · ${books.length} 本</div>
      </div>
    </div>`;
}

export function seriesCoverMarkup(book, { htmlEscape, readerCoverPlaceholder }) {
  const prog = Math.max(0, Math.min(100, book.progress || 0));
  return `${book.hasCover ? `<img class="sd-reader-cover-img" data-cover="${htmlEscape(book.id)}" alt="" draggable="false">` : ''}${readerCoverPlaceholder(book.title, book.author)}<div class="sd-reader-prog"><span>${prog}%</span></div>`;
}
