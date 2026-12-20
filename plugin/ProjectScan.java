import com.sun.source.tree.*;
import com.sun.source.util.*;
import javax.tools.*;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.*;
import java.util.stream.Collectors;
import static java.nio.charset.StandardCharsets.UTF_8;

// Parse syntax only. No build scripts, annotation processors or project classes run.
class ProjectScan {
    static final Set<String> excluded = Set.of("target","build","node_modules","out","dist","vendor","generated","generated-sources");
    final List<Path> sources = new ArrayList<>();
    final Set<String> builds = new TreeSet<>();
    final Map<String, String> tech = new TreeMap<>(), tests = new TreeMap<>();
    record Example(String file, long line, String type, String method, List<String> tags, List<String> calls, boolean moreCalls, boolean test, int rank, String detail) {}
    final List<Example> examples = new ArrayList<>();
    String topic = "";
    boolean json;
    static boolean contains(String value, String term) {
        return value.toLowerCase(Locale.ROOT).contains(term.toLowerCase(Locale.ROOT));
    }

    // Rank business operations ahead of generated accessors. Give other modules a turn.
    List<Example> selectExamples() {
        var ordered=examples.stream().filter(e -> topic.isEmpty() || contains(e.file,topic) || contains(e.method,topic))
            .sorted(Comparator.comparingInt(Example::rank).reversed()).toList();
        if(!topic.isEmpty() && ordered.stream().noneMatch(e->!e.test))
            throw new IllegalStateException("未命中正式代码，请换用模块名、类名或方法名");
        var selected=new LinkedHashSet<Example>();
        var modules=new HashSet<String>();
        for(var e:ordered) {
            if(!e.test && modules.add(e.file.split("/")[0]) && selected.size()<6) selected.add(e);
        }
        ordered.stream().filter(Example::test).limit(2).forEach(selected::add);
        var seen=new HashMap<String,Integer>();
        for (var e:ordered) {
            if(!e.test && seen.merge(e.file,1,Integer::sum)<=3 && selected.size()<18) selected.add(e);
        }
        for(var e:ordered) {
            if(selected.size()>=18) break;
            selected.add(e);
        }
        return selected.stream().limit(18).toList();
    }

    static String jsonStr(String s) {
        if (s == null) return "null";
        var sb = new StringBuilder(s.length() + 2).append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.append('"').toString();
    }

    static String jsonList(Collection<String> items) {
        return items.stream().map(ProjectScan::jsonStr).collect(Collectors.joining(",", "[", "]"));
    }

    static String jsonMap(Map<String, String> map) {
        return map.entrySet().stream()
            .map(e -> jsonStr(e.getKey()) + ":" + jsonStr(e.getValue()))
            .collect(Collectors.joining(",", "{", "}"));
    }

    void printText(List<Example> selected) {
        System.out.println("正式文件="+mainFiles+" 测试文件="+testFiles+" 跳过="+skipped+" 构建文件="+builds.stream().limit(10).toList());
        System.out.println("正式代码技术证据 "+tech);
        System.out.println("测试代码技术证据 "+tests);
        selected.forEach(e -> System.out.println(e.detail));
    }

    void printJson(List<Example> selected) {
        var buildList = builds.stream().limit(10).toList();
        var stats = "{\"mainFiles\":" + mainFiles
            + ",\"testFiles\":" + testFiles
            + ",\"skipped\":" + skipped
            + ",\"builds\":" + jsonList(buildList) + "}";
        var methods = selected.stream().map(e ->
            "{\"file\":" + jsonStr(e.file)
            + ",\"line\":" + e.line
            + ",\"type\":" + jsonStr(e.type)
            + ",\"method\":" + jsonStr(e.method)
            + ",\"tags\":" + jsonList(e.tags)
            + ",\"calls\":" + jsonList(e.calls)
            + ",\"moreCalls\":" + e.moreCalls
            + ",\"test\":" + e.test
            + ",\"rank\":" + e.rank + "}"
        ).collect(Collectors.joining(",", "[", "]"));
        System.out.println("{\"stats\":" + stats
            + ",\"tech\":" + jsonMap(tech)
            + ",\"tests\":" + jsonMap(tests)
            + ",\"methods\":" + methods + "}");
    }
    int mainFiles, testFiles, skipped;
    long bytes;

    static String relative(Path p) {
        return Path.of("").toAbsolutePath().relativize(p.toAbsolutePath()).toString().replace('\\','/');
    }

    void collect() throws Exception {
        Files.walkFileTree(Path.of("." ).toAbsolutePath().normalize(), new SimpleFileVisitor<Path>() {
            public FileVisitResult preVisitDirectory(Path p, BasicFileAttributes a) {
                String n=p.getFileName().toString();
                return !relative(p).isEmpty() && (n.startsWith(".") || excluded.contains(n))
                    ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
            }
            public FileVisitResult visitFile(Path p, BasicFileAttributes a) {
                if (!a.isRegularFile()) return FileVisitResult.CONTINUE;
                String name=p.getFileName().toString();
                if (Set.of("pom.xml","build.gradle","build.gradle.kts").contains(name)) builds.add(relative(p));
                if (name.endsWith(".java")) {
                    if (a.size()>512000 || bytes+a.size()>32_000_000 || sources.size()>=5000) skipped++;
                    else { sources.add(p); bytes+=a.size(); }
                }
                return FileVisitResult.CONTINUE;
            }
            public FileVisitResult visitFileFailed(Path p, java.io.IOException e) {
                skipped++; return FileVisitResult.CONTINUE;
            }
        });
        Collections.sort(sources);
    }

    static final String[][] rules = {
        {"Spring Boot","org.springframework.boot","SpringBootApplication|SpringApplication"},
        {"Spring Web","org.springframework.web","RestController|RequestMapping|GetMapping|PostMapping|PutMapping|DeleteMapping|PatchMapping"},
        {"Spring Transactions","org.springframework.transaction","Transactional|TransactionTemplate"},
        {"Spring Data JPA","org.springframework.data.jpa","JpaRepository|JpaSpecificationExecutor"},
        {"JPA","jakarta.persistence","Entity|EntityManager"},
        {"MyBatis","org.mybatis.spring","MapperScan|MapperScannerConfigurer|SqlSessionFactoryBean"},
        {"Elasticsearch","org.springframework.data.elasticsearch","ElasticsearchOperations|ElasticsearchRepository|ElasticsearchTemplate"},
        {"Spring Security","org.springframework.security","SecurityFilterChain|HttpSecurity|AuthenticationManager|SecurityContextHolder"},
        {"MyBatis","org.apache.ibatis","Mapper|Select|Insert|Update|Delete|SqlSession"},
        {"MyBatis-Plus","com.baomidou.mybatisplus","BaseMapper|ServiceImpl|QueryWrapper|LambdaQueryWrapper"},
        {"Redis","org.springframework.data.redis","RedisTemplate|StringRedisTemplate|RedisOperations|ReactiveRedisTemplate"},
        {"Kafka","org.springframework.kafka","KafkaListener|KafkaTemplate"},
        {"RabbitMQ","org.springframework.amqp","RabbitListener|RabbitTemplate"},
        {"Spring JDBC","org.springframework.jdbc","JdbcTemplate|NamedParameterJdbcTemplate"},
        {"JDBC","java.sql","DriverManager|Connection|PreparedStatement"},
        {"JavaParser","com.github.javaparser","JavaParser|StaticJavaParser|MethodDeclaration"},
        {"Java NIO","java.nio.file","Files|Path|Paths"},
        {"Java 并发","java.util.concurrent","CompletableFuture|ExecutorService|ThreadPoolExecutor|ConcurrentHashMap"},
        {"JUnit","org.junit","Test|ParameterizedTest|Assertions"}
    };

    static final Map<String,List<String[]>> byIdentifier = new HashMap<>();
    static {
        for (var rule : rules)
            for (String id : rule[2].split("\\|"))
                byIdentifier.computeIfAbsent(id,k -> new ArrayList<>()).add(rule);
    }

    // MethodTree starts at the first annotation. Read tokens after the return
    // type, skipping comments even when they contain the method name.
    static final java.util.regex.Pattern signatureToken = java.util.regex.Pattern.compile(
        "//[^\\r\\n]*|(?s:/\\*.*?\\*/)|([\\p{javaJavaIdentifierStart}][\\p{javaJavaIdentifierPart}]*)");

    void analyze(CompilationUnitTree unit,Trees trees) throws java.io.IOException {
        var source=unit.getSourceFile().getCharContent(true);
        String file=relative(Path.of(unit.getSourceFile().toUri()));
        boolean test=file.matches("(.*/)?src/(test|integrationTest|testFixtures)/.*")
            || (!file.matches("(.*/)?src/main/.*") && file.matches(".*(Test|Tests|IT)\\.java"));
        if (test) testFiles++; else mainFiles++;
        var imports=unit.getImports().stream().map(i->i.getQualifiedIdentifier().toString()).toList();
        new TreeScanner<Void,Void>() {
            String at(Tree t){
                long pos=trees.getSourcePositions().getStartPosition(unit,t);
                return file+":"+unit.getLineMap().getLineNumber(pos);
            }
            long methodLine(MethodTree method) {
                var positions=trees.getSourcePositions();
                int start=(int)positions.getEndPosition(unit,method.getReturnType());
                int end=(int)positions.getStartPosition(unit,method.getBody());
                // Legacy syntax such as int values()[] embeds the name in the type span.
                if (method.getReturnType() instanceof ArrayTypeTree)
                    start=(int)positions.getStartPosition(unit,method.getReturnType());
                if(start>=0 && end>start) {
                    var tokens=signatureToken.matcher(source).region(start,end);
                    while(tokens.find()) {
                        if(method.getName().toString().equals(tokens.group(1)))
                            return unit.getLineMap().getLineNumber(tokens.start());
                    }
                }
                long pos=positions.getStartPosition(unit,method.getReturnType());
                return unit.getLineMap().getLineNumber(pos);
            }
            public Void visitIdentifier(IdentifierTree t, Void unused) {
                String id=t.getName().toString();
                for (var rule:byIdentifier.getOrDefault(id,List.of())) {
                    boolean matches=imports.stream().anyMatch(i->i.startsWith(rule[1]+".") && (i.endsWith("."+id)||i.endsWith(".*")));
                    if(matches) (test?tests:tech).putIfAbsent(rule[0],id+" @ "+at(t));
                }
                return null;
            }
            public Void visitMethod(MethodTree m,Void unused) {
                if (m.getBody()==null || m.getName().toString().equals("<init>")) return null;
                // Retain project-wide technology evidence without ranking unrelated methods.
                if(!topic.isEmpty() && !contains(file,topic) && !contains(m.getName().toString(),topic))
                    return super.visitMethod(m,unused);
                var calls=new LinkedHashSet<String>();
                new TreeScanner<Void,Void>() {
                    public Void visitMethodInvocation(MethodInvocationTree t,Void v){
                        var target=t.getMethodSelect();
                        String name=target instanceof MemberSelectTree s?s.getIdentifier().toString():target.toString();
                        if(!name.matches("(get|set|is)[A-Z].*|toString|equals|of|add|size|stream|collect|map|filter|forEach|asList")) {
                            String receiver=target instanceof MemberSelectTree s && s.getExpression() instanceof IdentifierTree id
                                ? id.getName()+"." : "";
                            calls.add(receiver+name);
                        }
                        return super.visitMethodInvocation(t,v);
                    }
                }.scan(m.getBody(),null);
                var tags=m.getModifiers().getAnnotations().stream().map(a->a.getAnnotationType().toString()).toList();
                String method=m.getName().toString();
                int rank=Math.min(calls.size(),14);
                if(file.matches(".*(ServiceImpl|Service|Consumer|Receiver|Sender)\\.java")) rank+=6;
                if(tags.stream().anyMatch(t->t.matches("Transactional|RabbitListener|KafkaListener|Scheduled"))) rank+=9;
                if(m.getModifiers().getFlags().contains(javax.lang.model.element.Modifier.PUBLIC)) rank+=2;
                if(!topic.isEmpty() && method.equalsIgnoreCase(topic)) rank+=40;
                var list=new ArrayList<>(calls);
                list.sort(Comparator.comparingInt(c -> c.matches("(?i).*(send|redis|publish|consume|stock|rollback|commit|cache|lock|payment|order|insert|update|delete|execute|retry|compareAndSet).*")?0:1));
                var important=new HashSet<>(list.stream().limit(10).toList());
                var selectedCalls=calls.stream().filter(important::contains).toList();
                boolean moreCalls=calls.size()>10;
                String evidence=String.join(",", selectedCalls)+(moreCalls?",…":"");
                long line=methodLine(m);
                String fileName=Path.of(file).getFileName().toString();
                String type=fileName.endsWith(".java")?fileName.substring(0,fileName.length()-5):fileName;
                String detail=(test?"[测试] ":"")+file+":"+line+" "+tags+" "+method+" calls="+evidence;
                examples.add(new Example(file,line,type,method,tags,selectedCalls,moreCalls,test,rank,detail));
                return super.visitMethod(m,unused);
            }
        }.scan(unit.getTypeDecls(),null);
    }

    void run() throws Exception {
        collect();
        if(sources.isEmpty()) throw new IllegalStateException("未发现 Java 源文件，请切换到 Java 项目");
        JavaCompiler compiler=ToolProvider.getSystemJavaCompiler();
        if(compiler==null) throw new IllegalStateException("当前 Java 环境缺少编译器（可能仅安装了 JRE），请安装完整 JDK 21");
        try(var fm=compiler.getStandardFileManager(null,Locale.ROOT,UTF_8)) {
            for(int i=0;i<sources.size();i+=100) {
                var files=fm.getJavaFileObjectsFromPaths(sources.subList(i,Math.min(i+100,sources.size())));
                var errors=new DiagnosticCollector<JavaFileObject>();
                var task=(JavacTask)compiler.getTask(null,fm,errors,List.of("-proc:none"),null,files);
                var units=task.parse();
                var trees=Trees.instance(task);
                for(var u:units) {
                    if(errors.getDiagnostics().stream().anyMatch(d->d.getKind()==Diagnostic.Kind.ERROR && d.getSource()!=null && d.getSource().toUri().equals(u.getSourceFile().toUri()))) skipped++;
                    else analyze(u,trees);
                }
            }
        }
        if(mainFiles==0) throw new IllegalStateException("没有可解析的正式 Java 源文件");
        var selected=selectExamples();
        if(json) printJson(selected); else printText(selected);
    }
    public static void main(String[] args) throws Exception {
        var scan=new ProjectScan();
        boolean endOfOptions=false;
        for(var arg:args) {
            if(!endOfOptions && arg.equals("--")) endOfOptions=true;
            else if(!endOfOptions && arg.equals("--json")) scan.json=true;
            else if(scan.topic.isEmpty()) scan.topic=arg;
        }
        scan.run();
    }
}
