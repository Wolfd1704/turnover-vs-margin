'use strict';

const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('node:path');

// Убираем стандартное меню — калькулятору оно не нужно,
// но оставляем горячие клавиши копирования/вставки и обновления.
Menu.setApplicationMenu(Menu.buildFromTemplate([
  { role: 'fileMenu', label: 'Файл' },
  { role: 'editMenu', label: 'Правка' },
  {
    label: 'Вид',
    submenu: [
      { role: 'reload', label: 'Пересчитать (сброс вида)' },
      { role: 'resetZoom', label: 'Сбросить масштаб' },
      { role: 'zoomIn', label: 'Крупнее' },
      { role: 'zoomOut', label: 'Мельче' },
      { type: 'separator' },
      { role: 'togglefullscreen', label: 'Во весь экран' },
      { role: 'toggleDevTools', label: 'Инструменты разработчика' }
    ]
  }
]));

function createWindow() {
  const win = new BrowserWindow({
    width: 1240,
    height: 940,
    minWidth: 420,
    minHeight: 560,
    title: 'Оборачиваемость vs маржа',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    backgroundColor: '#0c1116',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));

  // Всё, что не наш файл, открываем в системном браузере, а не в окне приложения.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });

  return win;
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
