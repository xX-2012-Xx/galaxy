# Проект «Галактика 14400» (hex-galaxy)

Космическая стратегия на карте из 14 400 гексов. Чистый JavaScript, без сборщика:
`index.html` + `style.css` + модули в `js/`. Сейв — в `localStorage` браузера.

## Запуск
- `play.vbs` — отдельное окно браузера (Edge/Chrome), сбрасывает кэш.
- Либо открыть `index.html` в браузере.
- Ярлык на рабочем столе: «Галактика 14400».

## Структура
- `js/ui.js` — интерфейс (большой монолит)
- `js/game.js` — игровая логика
- `js/gen.js` — генерация мира
- `js/data.js` — данные/баланс
- `js/i18n.js` — локализация
- `test/` — тесты и бандл

## Проверки перед коммитом
```powershell
npm test        # check + ids + uismoke + anim + consistency + sim + tribe
npm run test:server
npm run lint
npm run coverage
npm run bench
```

## Синхронизация с GitHub (обязательно)
Репозиторий: https://github.com/daniileremeev94-hash/galaxy (ветка `main`).

После каждого законченного этапа разработки:
```powershell
git add -A
git commit -m "Краткое описание изменений"
git push origin main
```
Или одной командой: `push.cmd "Краткое описание изменений"`.

- Никогда не коммитить `node_modules/` и `galaxy-single.html` (они в `.gitignore`).
- Перед push убедиться, что тесты проходят, если менялась логика.
- Сообщения коммитов — по-русски, по делу.

## Стиль
- Отвечать пользователю по-русски.
- Правки делать в существующем стиле кода, без лишних рефакторингов «заодно».
