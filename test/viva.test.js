import test from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath } from "node:url"
import plugin, {
  createScanner, createPicker,
  parseArgs,
  buildPrompt,
  scopeRound,
  scan,
  resolveJava,
  formatScanError,
  isClarification,
  formatMethod,
  formatTech,
  endMarker
} from "../plugin/index.js"

const execFileAsync = promisify(execFile)
const start = buildPrompt(parseArgs("start"), "example")
const user = text => ({role:"user",content:[{type:"text",text}]})
const assistant = text => ({role:"assistant",content:[{type:"text",text}]})

test("default level, single-keyword shorthand and topic validation", () => {
  assert.deepEqual(parseArgs("start"), {level:"校招",topic:""})
  assert.deepEqual(parseArgs("start 实习"), {level:"实习",topic:""})
  assert.deepEqual(parseArgs("start Order"), {level:"校招",topic:"Order"})
  assert.deepEqual(parseArgs("start mall-search"), {level:"校招",topic:"mall-search"})
  assert.deepEqual(parseArgs("start 进阶 mall-search"), {level:"进阶",topic:"mall-search"})
  for(const invalid of [
    "grade",
    "start constructor Order",
    "start ../x",
    "start 校招 ../x",
    "start a b",
    "start 校招 a b"
  ]) {
    assert.throws(()=>parseArgs(invalid), undefined, `expected throw for: ${invalid}`)
  }
})

test("resolveJava prefers JAVA_HOME binary and falls back to PATH", () => {
  const winJava = join("D:\\JDK21", "bin", "java.exe")
  assert.equal(resolveJava({JAVA_HOME:"D:\\JDK21"}, p => p === winJava, "win32"), winJava)
  const posixJava = join("/opt/jdk-21", "bin", "java")
  assert.equal(resolveJava({JAVA_HOME:"/opt/jdk-21"}, p => p === posixJava, "linux"), posixJava)
  assert.equal(resolveJava({JAVA_HOME:"/missing/jdk"}, () => false, "linux"), "java")
  assert.equal(resolveJava({}, () => true, "win32"), "java")
})

test("formatScanError and scan classify Java environment failures", async () => {
  assert.match(formatScanError({code:"ENOENT"}), /未找到 java 命令/)
  assert.match(formatScanError({killed:true}), /扫描超时/)
  assert.match(formatScanError({code:"ETIMEDOUT"}), /扫描超时/)
  assert.match(
    formatScanError({stderr:"java.lang.IllegalStateException: 当前 Java 环境缺少编译器（可能仅安装了 JRE），请安装完整 JDK 21"}),
    /缺少编译器/
  )
  assert.match(
    formatScanError({stderr:"java.lang.UnsupportedClassVersionError: bad class file version 65.0"}),
    /版本过低/
  )
  assert.match(
    formatScanError({stderr:"error: release version 21 not supported"}),
    /版本过低/
  )
  assert.match(formatScanError({stderr:"java.lang.NoClassDefFoundError: javax/tools/ToolProvider"}), /缺少编译器/)
  assert.match(formatScanError(new SyntaxError("Unexpected token")), /解析失败/)
  assert.match(formatScanError({stderr:"unknown boom"}), /Java 项目扫描失败/)

  await assert.rejects(
    scan(process.cwd(), "Order", { exec: async () => ({stdout:"not-json"}) }),
    /解析失败/
  )
  await assert.rejects(
    scan(process.cwd(), "Order", { exec: async () => { throw {code:"ENOENT"} } }),
    /未找到 java 命令/
  )

  let capturedArgs = []
  const mocked = await scan(process.cwd(), "--json", {
    javaBin: "custom-java",
    exec: async (bin, args) => {
      assert.equal(bin, "custom-java")
      capturedArgs = args
      return {stdout:JSON.stringify({stats:{mainFiles:1,testFiles:0,skipped:0,builds:[]},tech:{},tests:{},methods:[]})}
    }
  })
  assert.equal(mocked.stats.mainFiles, 1)
  const sep = capturedArgs.indexOf("--")
  assert.ok(sep > 0)
  assert.equal(capturedArgs[sep - 1], "--json")
  assert.equal(capturedArgs[sep + 1], "--json")
})

test("scope answers, review and training to the latest interview", () => {
  for(const input of ["我会先查订单","复盘","换个场景再考我"]){
    const messages=[user(start),user("old"),user(start),user(input)]
    scopeRound({messages})
    assert.equal(messages.length,2)
    assert.equal(messages[1].content[0].text,input)
  }
})

test("leave ordinary chats and exited interviews intact", () => {
  for(const messages of [
    [user("old"), user("复盘")],
    [user("old"),user(start),user("退出面试"),user("复盘")]
  ]){
    const original=structuredClone(messages)
    scopeRound({messages})
    assert.deepEqual(messages,original)
  }
})

test("auto-restore context after endMarker and re-scope on reinforcement", () => {
  const afterReview = [
    user("dev chat before"),
    user(start),
    user("我会先查订单状态"),
    assistant("复盘内容\n" + endMarker),
    user("回到代码里帮我改个函数")
  ]
  const snapshot1 = structuredClone(afterReview)
  scopeRound({messages:afterReview})
  assert.deepEqual(afterReview, snapshot1)

  const reinforce = [
    user("dev chat before"),
    user(start),
    user("我会先查订单状态"),
    assistant("复盘内容\n" + endMarker),
    user("换个场景再考我")
  ]
  scopeRound({messages:reinforce})
  assert.deepEqual(reinforce.slice(0,-1), [
    user(start),
    user("我会先查订单状态"),
    assistant("复盘内容\n" + endMarker)
  ])

  const afterReinforceReview = [
    ...reinforce,
    assistant("强化点评内容\n" + endMarker),
    user("继续开发")
  ]
  const snapshot2 = structuredClone(afterReinforceReview)
  scopeRound({messages:afterReinforceReview})
  assert.deepEqual(afterReinforceReview, snapshot2)
})

test("isClarification excludes short clarifications from answer count", () => {
  assert.equal(isClarification("这题什么意思？"), true)
  assert.equal(isClarification("能再说一遍吗?"), true)
  assert.equal(isClarification("是指哪一个接口"), true)
  assert.equal(isClarification("复盘？"), false)
  assert.equal(isClarification("我会先用分布式锁防止重复提交，然后再做数据库唯一索引兜底，这样会不会有性能问题？"), false)
  assert.equal(isClarification("先查库存再扣减"), false)

  const messages = [
    user(start),
    user("库存"),
    user("这题什么意思？"),
    user("超时"),
    user("已取消")
  ]
  scopeRound({messages})
  assert.equal(messages[0].content.length, 1)

  messages.push(user("验证库存守恒"))
  scopeRound({messages})
  assert.match(messages[0].content.at(-1).text, /禁止再次回补/)
})

test("register one command and a context hook",async()=>{
  let command,hook
  await plugin.setup({session:{hook:(name,fn)=>{hook=[name,fn]}},command:{transform:fn=>fn({add:c=>{command=c}})}})
  assert.equal(command.name,"viva")
  assert.deepEqual(hook,["context",scopeRound])
})

test("Java syntax scan returns structured JSON and preserves plain-text mode", async t=>{
  const dir=mkdtempSync(join(tmpdir(),"viva demo "))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  await assert.rejects(scan(dir,""),/未发现 Java/)
  function source(folder,name,body){
    mkdirSync(join(dir,folder),{recursive:true})
    writeFileSync(join(dir,folder,name+".java"),body)
  }
  source(
    "src/main/java",
    "OrderService",
    'import org.springframework.transaction.annotation.Transactional; class OrderService { @Transactional void buy(){ stock.reserve("private literal"); a1(); a2(); a3(); a4(); a5(); a6(); a7(); a8(); a9(); a10(); } }'
  )
  source("src/main/java/order's pack","QuoteSafe","class QuoteSafe { void helper(){ run(); } }")
  source("src/test/java","OrderTest","import org.junit.Test; class OrderTest { @Test void check(){} }")
  source("target","Generated","class Generated {}")
  writeFileSync(join(dir,"pom.xml"),"<project/>")

  const result=await scan(dir,"buy")
  assert.equal(result.stats.mainFiles, 2)
  assert.equal(result.stats.testFiles, 1)
  assert.equal(result.stats.skipped, 0)
  assert.deepEqual(result.stats.builds, ["pom.xml"])
  assert.match(result.tech["Spring Transactions"] || "", /Transactional @ .*OrderService\.java/)
  assert.match(result.tests["JUnit"] || "", /OrderTest\.java/)
  assert.equal(result.methods.length, 1)
  const m = result.methods[0]
  assert.equal(m.file, "src/main/java/OrderService.java")
  assert.equal(m.line, 1)
  assert.equal(m.type, "OrderService")
  assert.equal(m.method, "buy")
  assert.deepEqual(m.tags, ["Transactional"])
  assert.ok(m.calls.includes("stock.reserve"))
  assert.equal(m.moreCalls, true)
  assert.equal(m.test, false)
  assert.equal(typeof m.rank, "number")

  const full = await scan(dir, "")
  assert.match(full.tests["JUnit"] || "", /OrderTest\.java/)
  assert.ok(full.methods.some(x => x.file === "src/main/java/order's pack/QuoteSafe.java"))
  assert.doesNotMatch(JSON.stringify(full), /private literal|Generated/)
  await assert.rejects(scan(dir,"check"),/未命中正式代码/)

  const scanner = fileURLToPath(new URL("../plugin/ProjectScan.java", import.meta.url))
  const {stdout: textOut} = await execFileAsync("java", [
    "-Xmx384m","-Dfile.encoding=UTF-8","-Dstdout.encoding=UTF-8",scanner,"buy"
  ], {cwd:dir, timeout:45000, windowsHide:true, encoding:"utf8"})
  assert.match(textOut, /正式文件=2 测试文件=1/)
  assert.match(textOut, /Spring Transactions/)
  assert.match(textOut, /OrderService\.java:1 .*buy calls=stock\.reserve/)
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
  const byName = Object.fromEntries(result.methods.map(m => [m.method, m]))
  assert.equal(byName.submitOrder.line, 3)
  assert.equal(byName.consumeOrder.line, 8)
  assert.equal(byName.values.line, 9)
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

test("rotate directions, randomize within groups, ignore tests, note skipped files and keep explicit picks separate",()=>{
  const makeMethod = (file, line, type, method, calls, test=false) =>
    ({file, line, type, method, tags:[], calls, moreCalls:false, test, rank:1})
  const pool = {
    stats:{mainFiles:4,testFiles:1,skipped:2,builds:[]},
    tech:{"Redis":"RedisTemplate @ src/Seckill.java:1"},
    tests:{},
    methods:[
      makeMethod("DemoTest.java",1,"DemoTest","register",[],true),
      makeMethod("src/Seckill.java",2,"Seckill","submit",["send"]),
      makeMethod("src/Seckill.java",3,"Seckill","consume",["insert"]),
      makeMethod("src/Search.java",4,"Search","search",["query"]),
      makeMethod("src/Search.java",5,"Search","recommend",["weight"])
    ]
  }
  const choose=createPicker(()=>0)
  const first=choose(pool)
  assert.match(first.summary,/submit/)
  assert.match(first.summary,/注意：有 2 个 Java 文件因超限或解析失败被跳过/)
  assert.match(first.summary,/Redis=RedisTemplate/)
  assert.doesNotMatch(first.summary,/consume|DemoTest/)
  const twoMethods = {...pool, methods: pool.methods.slice(1,3)}
  assert.match(createPicker(()=>0.9)(twoMethods).summary,/consume/)
  assert.match(choose(pool,"Seckill").summary,/submit/)
  const second=choose(pool),third=choose(pool)
  assert.equal(new Set([first,second,third].map(x=>x.direction)).size,3)
  assert.notEqual(choose(pool).direction,third.direction)
  assert.throws(()=>choose({stats:{skipped:0},tech:{},methods:[]}),/正式方法/)
})

test("formatMethod and formatTech render readable summaries", () => {
  assert.equal(
    formatMethod({file:"a/OrderService.java",line:12,tags:["Transactional"],method:"buy",calls:["a","b"],moreCalls:true,test:false}),
    "a/OrderService.java:12 [Transactional] buy calls=a,b,…"
  )
  assert.equal(formatTech({}), "{}")
  assert.equal(formatTech({Redis:"RedisTemplate @ A.java:1"}), "{Redis=RedisTemplate @ A.java:1}")
})

test("interview angles stay tied to the selected project direction without visible control markers",()=>{
  for(const [label,term] of [["订单分页与关联查询","执行计划"],["缓存维护与性能","热点"],["搜索条件与相关性","召回"],["其他","Java 层"]]){
    const prompt=buildPrompt(parseArgs("start"),"Demo.java:3 [] run calls=load",label)
    assert.ok(prompt.includes(term))
    assert.ok(!prompt.includes(endMarker))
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
  const pool = {
    stats:{mainFiles:2,testFiles:0,skipped:0,builds:[]},
    tech:{},
    methods:[
      {file:"DemoController.java",line:4,type:"DemoController",method:"search",tags:[],calls:["service.search"],moreCalls:false,test:false,rank:1},
      {file:"DemoServiceImpl.java",line:9,type:"DemoServiceImpl",method:"search",tags:[],calls:["query","aggregate"],moreCalls:false,test:false,rank:2}
    ]
  }
  const choose=createPicker(()=>0)
  assert.match(choose(pool,"search").summary,/DemoServiceImpl/)
  const onlyController = {...pool, methods:[pool.methods[0]]}
  assert.match(choose(onlyController,"DemoController").summary,/DemoController/)
})

test("automatic close, repeated reviews and drills keep only this interview",()=>{
  const history=[user("dev0"),user(start),user("old answer"),user(start),assistant("Q1"),
    user("你这里说的超时是指生产者发送超时还是消费者处理超时？"),assistant("生产者"),
    user("answer1"),assistant("Q2"),user("answer2"),assistant("Q3"),
    user("answer3"),assistant("Q4"),user("answer4")]
  const view=extra=>{
    const messages=[...history,...extra]
    scopeRound({messages})
    return JSON.stringify(messages)
  }
  assert.match(view([]),/已完成四次作答/)
  history.push(assistant("unmarked review"),user("dev1"),assistant("implementation"))
  assert.match(view([user("继续开发")]),/dev0/)
  for(const request of ["再复盘一下","换个场景再考我","强化训练"]){
    const out=view([user(request)])
    assert.doesNotMatch(out,/dev0|old answer|dev1|implementation/)
    assert.match(out,/answer4/)
  }
  history.push(user("再复盘一下"),assistant("feedback"),user("dev2"),assistant("fix"),
    user("换个场景再考我"),assistant("practice question"))
  const drill=view([user("practice answer")])
  assert.doesNotMatch(drill,/dev0|dev1|dev2|old answer|implementation/)
  assert.match(drill,/只点评刚才/)
  history.push(user("practice answer"),assistant("practice review"))
  assert.match(view([user("继续开发")]),/dev2/)
  assert.doesNotMatch(view([user("复盘")]),/dev2/)
  assert.equal(history.at(-2).content.length,1)
})

test("quoted marker, clarifications and early review",()=>{
  const history=[user("dev0"),user(start),assistant("示例 "+endMarker+" 仍在提问")]
  for(const input of ["能再解释一下刚才提到的这两种方案分别适用于哪种场景吗？","你这里说的超时是指生产者发送超时还是消费者处理超时？"]){
    const messages=[...history,user(input)]
    scopeRound({messages})
    assert.doesNotMatch(JSON.stringify(messages),/dev0/)
    assert.match(JSON.stringify(messages),/不计作答/)
  }
  const messages=[...history,user("提前复盘"),assistant("done"),user("开发")]
  scopeRound({messages})
  assert.equal(messages[0].content[0].text,"dev0")
})

test("cache invalidation on edits, additions, removals and topic changes",async t=>{
  const dir=mkdtempSync(join(tmpdir(),"viva-cache-"))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  let calls=0
  const read=createScanner(async()=>({id:++calls,stats:{skipped:0}}))
  const file=join(dir,"A.java")
  writeFileSync(file,"class A {}")
  await read(dir)
  assert.equal((await read(dir)).id,1)
  writeFileSync(file,"class A {int x;}")
  assert.equal((await read(dir)).id,2)
  assert.equal((await read(dir,"A")).id,3)
  writeFileSync(join(dir,"B.java"),"class B {}")
  assert.equal((await read(dir)).id,4)
  rmSync(file)
  assert.equal((await read(dir)).id,5)
})

test("a clarification quoting a sequence leaves four real answers",()=>{
  const question="你这里说的明确结果是指立即返回最终订单状态，还是允许先受理再查询结果？"
  assert.equal(isClarification(question),true)
  assert.equal(isClarification("先受理再查询。"),false)
  const messages=[user(start),user(question),assistant("先受理"),user("A"),user("B"),user("C")]
  scopeRound({messages})
  assert.match(messages.at(-1).content.at(-1).text,/只追问第 4 题/)
})
