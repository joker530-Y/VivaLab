import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin, { createPicker, parseArgs, buildPrompt, scopeRound, scan } from "../plugin/index.js"

const start = buildPrompt(parseArgs("start"), "example")
const user = text => ({role:"user",content:[{type:"text",text}]})

test("default level and topic validation", () => {
  assert.deepEqual(parseArgs("start"), {level:"校招",topic:""})
  assert.equal(parseArgs("start 进阶 mall-search").topic,"mall-search")
  for(const invalid of ["grade","start constructor","start 校招 ../x","start 校招 a b"])
    assert.throws(()=>parseArgs(invalid))
})

test("scope answers, review and training to the latest interview", () => {
  for(const input of ["我会先查订单","复盘","换个场景再考我"]){
    const messages=[user(start),user("old"),user(start),user(input)]
    scopeRound({messages})
    assert.deepEqual(messages,[user(start),user(input)])
  }
})

test("leave ordinary chats and exited interviews intact", () => {
  for(const messages of [[user("old"), user("复盘")],[user("old"),user(start),user("退出面试"),user("复盘")]]){
    const original=structuredClone(messages)
    scopeRound({messages})
    assert.deepEqual(messages,original)
  }
})

test("register one command and a context hook",async()=>{
  let command,hook
  await plugin.setup({session:{hook:(name,fn)=>{hook=[name,fn]}},command:{transform:fn=>fn({add:c=>{command=c}})}})
  assert.equal(command.name,"viva")
  assert.deepEqual(hook,["context",scopeRound])
})

test("Java syntax scan without project dependencies", async t=>{
  const dir=mkdtempSync(join(tmpdir(),"viva demo "))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  await assert.rejects(scan(dir,""),/未发现 Java/)
  function source(folder,name,body){
    mkdirSync(join(dir,folder),{recursive:true})
    writeFileSync(join(dir,folder,name+".java"),body)
  }
  source("src/main/java","OrderService",'import org.springframework.transaction.annotation.Transactional; class OrderService { @Transactional void buy(){ stock.reserve("private literal"); } }')
  source("src/test/java","OrderTest","import org.junit.Test; class OrderTest { @Test void check(){} }")
  source("target","Generated","class Generated {}")
  const result=await scan(dir,"buy")
  assert.match(result,/正式文件=1 测试文件=1/)
  assert.match(result,/Spring Transactions/)
  assert.match(result,/测试代码技术证据 .*JUnit/)
  assert.match(result,/OrderService.java:1 .*buy calls=stock.reserve/)
  assert.doesNotMatch(result,/private literal|Generated/)
  await assert.rejects(scan(dir,"check"),/未命中正式代码/)
})

test("method lines skip annotations, multiline signatures and misleading comments", async t=>{
  const dir=mkdtempSync(join(tmpdir(),"viva-lines-"))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  writeFileSync(join(dir,"Demo.java"),[
    "class Demo {",
    "  @Override",
    "  public void submitOrder() {}",
    "  @Override",
    "  @Transactional(rollbackFor = Exception.class)",
    "  public <T> T /* consumeOrder( */",
    "  // consumeOrder(",
    "  consumeOrder(T item) { return item; }",
    "  int values()[] { return null; }",
    "}"
  ].join("\r\n"))
  const result=await scan(dir,"")
  assert.match(result,/Demo.java:3 .* submitOrder calls=/)
  assert.match(result,/Demo.java:8 .* consumeOrder calls=/)
  assert.match(result,/Demo.java:9 .* values calls=/)
})

test("review instructions address duplicate releases and cross-store failures",()=>{
  assert.doesNotMatch(start,/库存回补/)
  const original=user(start)
  const messages=[original,user("库存"),user("复盘")]
  scopeRound({messages})
  assert.match(messages[0].content.at(-1).text,/禁止再次回补/)
  assert.equal(original.content.length,1)
  const other=[user(start),user("搜索"),user("复盘")]
  scopeRound({messages:other})
  assert.equal(other[0].content.length,1)
})

test("rotate directions, randomize within groups, ignore tests and keep explicit picks separate",()=>{
  const pool=[
    "[测试] DemoTest.java:1 [] register calls=",
    "src/Seckill.java:2 [] submit calls=send",
    "src/Seckill.java:3 [] consume calls=insert",
    "src/Search.java:4 [] search calls=query",
    "src/Search.java:5 [] recommend calls=weight"
  ].join("\n")
  const choose=createPicker(()=>0)
  const first=choose(pool)
  assert.match(first.summary,/submit/)
  assert.doesNotMatch(first.summary,/consume|DemoTest/)
  assert.match(createPicker(()=>0.9)(pool.split("\n").slice(1,3).join("\n")).summary,/consume/)
  assert.match(choose(pool,"Seckill").summary,/submit/)
  const second=choose(pool),third=choose(pool)
  assert.equal(new Set([first,second,third].map(x=>x.direction)).size,3)
  assert.notEqual(choose(pool).direction,third.direction)
  assert.throws(()=>choose(""),/正式方法/)
})

test("interview angles stay tied to the selected project direction",()=>{
  for(const [label,term] of [["订单分页与关联查询","执行计划"],["缓存维护与性能","热点"],["搜索条件与相关性","召回"],["其他","Java 层"]]){
    const prompt=buildPrompt(parseArgs("start"),"Demo.java:3 [] run calls=load",label)
    assert.ok(prompt.includes(term))
    assert.match(prompt,/第四次作答后直接复盘/)
    assert.doesNotMatch(prompt,/第三轮要求|回答三轮/)
  }
})

test("defer inventory guidance until answer four or explicit review",()=>{
  const messages=[user(start),user("库存"),user("超时"),user("已取消")]
  scopeRound({messages})
  assert.equal(messages[0].content.length,1)
  messages.push(user("验证库存守恒"))
  scopeRound({messages})
  assert.match(messages[0].content.at(-1).text,/禁止再次回补/)
})

test("prefer the service for same-name methods, allow explicit controller scans",()=>{
  const controller="DemoController.java:4 [] search calls=service.search"
  const service="DemoServiceImpl.java:9 [] search calls=query,aggregate"
  const choose=createPicker(()=>0)
  assert.match(choose(controller+"\n"+service,"search").summary,/DemoServiceImpl/)
  assert.match(choose(controller,"DemoController").summary,/DemoController/)
})
