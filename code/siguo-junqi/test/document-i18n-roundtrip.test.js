import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {translateText} from '../public/i18n.js';

const chinese='<main class="document-shell"><h1>对局规则</h1><p>四国军棋 · BOT API</p></main>';
function installDom(html){
  const stubElement=(html)=>({innerHTML:html,dataset:{},nodeType:1,matches:()=>false,closest:()=>null,hasAttribute:()=>false,getAttribute:()=>null,setAttribute(){},querySelectorAll:()=>[]});
  const main=stubElement(html),body=stubElement('');
  globalThis.document={
    body,head:{},documentElement:{lang:'zh-CN'},title:'规则 · 四国军棋',
    querySelectorAll:selector=>selector==='main.document-shell'?[main]:[],
    createTreeWalker:()=>({nextNode:()=>null})
  };
  globalThis.localStorage={getItem:key=>key==='junqi-language'?'en':null,setItem(){}};
  globalThis.MutationObserver=class{observe(){}disconnect(){}};
  globalThis.NodeFilter={SHOW_TEXT:4};
  globalThis.window={addEventListener(){},alert(){},confirm(){},prompt(){}};
  return main;
}

test('文档中文原文在 i18n 初始化前留存，英中往返后完全一致',async()=>{
  const main=installDom(chinese);
  const {originalDocumentHtml}=await import('../public/i18n.js?roundtrip='+Date.now());
  const snapshot=originalDocumentHtml(main);
  assert.equal(snapshot,chinese);
  // 模拟切到英文：正文被英文文案覆盖，中文原文仍只存在于快照中。
  const english=snapshot.replace('对局规则',translateText('对局规则','en'));
  assert.notEqual(english,snapshot);main.innerHTML=english;
  // 模拟 site-shell 的中文恢复路径。
  main.innerHTML=originalDocumentHtml(main);
  assert.equal(main.innerHTML,chinese);
});

test('文档语言切换由 site-shell 独占，构建模板源级标记 data-no-i18n',async()=>{
  const [shell,pages,locales]=await Promise.all([
    readFile(new URL('../public/site-shell.js',import.meta.url),'utf8'),
    readFile(new URL('../scripts/build-pages.js',import.meta.url),'utf8'),
    readFile(new URL('../scripts/build-locales.js',import.meta.url),'utf8')
  ]);
  assert.match(shell,/documentMain\.dataset\.noI18n=''/);
  assert.match(shell,/originalDocumentHtml\(documentMain\)/);
  assert.match(pages,/data-no-i18n/);
  assert.match(pages,/marked\.parse\(markdown\),'document-shell',true\)/);
  // 英文页面仍由 build-locales 写入 main 内部，标记不会破坏该流程。
  assert.ok(locales.includes('(<main[^>]*>)'));
});
