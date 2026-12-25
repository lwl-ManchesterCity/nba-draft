import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const page=await browser.newPage({viewport:{width:390,height:844}});
try{
 await page.goto('http://127.0.0.1:5188/');
 await page.getByRole('button',{name:/混合模式/}).click();
 await page.waitForFunction(()=>document.querySelector('.new-intro')?.textContent.includes('142'));
 await page.getByRole('button',{name:/开始选秀/}).click();
 for (const name of ['Michael Jordan','Ron Artest','LeBron James']) {await page.getByLabel('搜索球员').fill(name);await page.locator('.player').filter({hasText:name}).click();}
 await page.getByLabel('搜索球员').fill('');
 for(let i=3;i<10;i++)await page.locator('.player').first().click();
 assert.equal(await page.locator('.slot.filled').count(),10);
 await page.locator('.roster').first().getByRole('button',{name:/下移/}).first().click();
 await page.getByText('查看阵容复盘').click();await page.waitForSelector('.review-modal',{timeout:60000});
 await page.getByRole('tab',{name:/五位对位/}).click();
 await page.getByRole('button',{name:/展开全部/}).click();
 assert.match(await page.locator('.review-modal').innerText(),/1987-88/);
 assert.match(await page.locator('.review-modal').innerText(),/NBA 2K26/);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.locator('.close').click();await page.getByText('重新开始').click();
 await page.locator('.bp-option button').click();
 await page.getByRole('button',{name:/开始选秀/}).click();
 for(let i=0;i<20;i++)await page.locator('.player').first().click();
 assert.equal(await page.locator('.slot.filled').count(),10);
 assert.equal(await page.locator('.ban-player').count(),10);
 await page.getByRole('button',{name:/撤销/}).click();
 assert.equal(await page.locator('.slot.filled').count(),9);
 console.log('混合模式：指定球员、移动位置、复盘、缺失值、窄屏、BP 和撤销通过');
}finally{await browser.close()}
