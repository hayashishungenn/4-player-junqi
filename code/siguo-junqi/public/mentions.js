// 浏览器端共享的 @ 提及解析：只接受字母、数字、下划线和汉字，且 @ 前不能是用户名字符或另一个 @。
const mentionPattern=/(?:^|[^A-Za-z0-9_一-鿿@])@([A-Za-z0-9_一-鿿]+)/g;
export function mentionedNames(text){
  return [...String(text||'').matchAll(mentionPattern)].map(match=>match[1].toLowerCase());
}
export {mentionPattern};
