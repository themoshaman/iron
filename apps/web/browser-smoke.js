'use strict';
// Optional independent real-browser test. Playwright and Chromium are test-only
// dependencies; running the generated UI needs neither a server nor Node.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),crypto=require('node:crypto'),{pathToFileURL}=require('node:url');
const Build=require('../../src/ui-build');
async function run(){
  const {chromium}=require('playwright');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-ui-real-browser-'));
  let browser;
  try{
    const sourcePath=path.join(__dirname,'queue.iron');
    const source=fs.readFileSync(sourcePath,'utf8');
    const dest=path.join(dir,'queue.html'),build=Build.build(sourcePath,path.join(__dirname,'queue.ui.json'),dest);
    browser=await chromium.launch({...(process.env.IRON_UI_CHROMIUM?{executablePath:process.env.IRON_UI_CHROMIUM}:{}),headless:true});
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const requests=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
    page.on('request',r=>requests.push(r.url()));
    await page.goto(pathToFileURL(dest).href);
    const text=id=>page.locator('#'+id).innerText();
    assert.equal(await text('view_progress'),'0/3');assert.equal(await text('view_score'),'3');assert.match(await text('meta'),/verified WASM/);
    await page.locator('#act_complete').click();assert.equal(await text('view_progress'),'1/3');assert.equal(await text('view_score'),'4');
    const attack='</script><img src="http://127.0.0.1:9/x" onerror="globalThis.pwned=1"><script>globalThis.pwned=1</script>';
    await page.locator('#input_add').fill(attack);await page.locator('#act_add').click();
    await page.locator('#input_rename').fill(attack);await page.locator('#act_rename').click();
    assert.equal(await text('view_heading'),attack);
    assert.ok((await text('view_tasks')).includes(attack));
    assert.equal(await page.locator('img').count(),0);
    assert.equal(await page.locator('script').count(),1);
    assert.equal(await page.evaluate(()=>Boolean(globalThis.pwned)),false);
    await page.locator('summary').click();
    await page.locator('#source').fill(source.replace('completed + 1','completed + 2'));await page.locator('#swap').click();
    await page.locator('#act_complete').click();assert.equal(await text('view_progress'),'3/4');assert.equal(await text('view_score'),'12');
    await page.locator('#source').fill('invalid');await page.locator('#swap').click();assert.match(await text('status'),/IRON UI:/);
    assert.equal(await text('view_progress'),'3/4');
    await page.locator('#rollback').click();await page.locator('#act_reset').click();await page.locator('#act_complete').click();
    assert.equal(await text('view_progress'),'1/4');assert.equal(await text('view_score'),'4');
    const wide=await page.evaluate(()=>({view:innerWidth,body:document.documentElement.scrollWidth}));
    assert.ok(wide.body<=wide.view);
    await page.setViewportSize({width:390,height:844});await page.locator('summary').click();
    const narrow=await page.evaluate(()=>({view:innerWidth,body:document.documentElement.scrollWidth}));
    assert.ok(narrow.body<=narrow.view);
    assert.equal(await page.locator('#act_complete').isVisible(),true);
    if(process.env.IRON_UI_SCREENSHOT)await page.screenshot({path:process.env.IRON_UI_SCREENSHOT,fullPage:true});
    assert.deepEqual(errors,[]);
    assert.deepEqual(requests,[pathToFileURL(dest).href]);
    return {status:'passed',browser:browser.version(),bundleSHA256:build.sha256,sourceSHA256:crypto.createHash('sha256').update(source).digest('hex'),wide,narrow,externalRequests:0,pageErrors:0,checks:['actual file:// page and CSP','real WASM projection','complete and add and rename','inert XSS text','hot-swap action changed','invalid swap withheld','rollback retained state','responsive wide/narrow layout']};
  }finally{if(browser)await browser.close();fs.rmSync(dir,{recursive:true,force:true});}
}
run().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e);process.exitCode=1;});
