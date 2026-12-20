import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import plugin, { parseArgs, buildPrompt, scopeRound, scan } from "../plugin/index.js"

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
