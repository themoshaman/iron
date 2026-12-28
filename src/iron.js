// IRON 0.12.0-rc.1 — no JS code generation. Both front ends use this exact interpreter.
(function (root, factory) {
  'use strict';
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex'));
  else root.Iron = factory();
})(globalThis, function (loadedSourceSha256) {
  'use strict';

  const version = '0.12.0-rc.1';
  const nativeTraceVersion = '0.4.0'; // Preserve the verified IRON-NATIVE/1 byte format.
  const contracts = typeof module==='object' && module.exports?require('./checks'):globalThis.IronChecks;
  // The browser standalone lab intentionally retains the bootstrap host pass.
  // The Node compiler runs std/effects.iron for eligible typed call graphs.
  const selfHostedEffects=typeof module==='object'&&module.exports?require('./effect-pass'):null;
  const sparseEffects=typeof module==='object'&&module.exports?require('./effect-sparse-pass'):null;
  const effectBootstrap=Symbol('private compiler-pass bootstrap');
  const parserCompilerData=Symbol('private large declaration compiler parser value budget');
  const selfHostedTypes=typeof module==='object'&&module.exports?require('./type-pass'):null;
  const selfHostedLexer=typeof module==='object'&&module.exports?require('./lexer-pass'):null;
  const selfHostedResolver=typeof module==='object'&&module.exports?require('./resolver-pass'):null;
  const selfHostedOwnership=typeof module==='object'&&module.exports?require('./ownership-pass'):null;
  const selfHostedGlobal=typeof module==='object'&&module.exports?require('./global-pass'):null;
  const selfHostedParser=typeof module==='object'&&module.exports?require('./parser-pass'):null;
  const selfHostedRefinement=typeof module==='object'&&module.exports?require('./refinement-pass'):null;
  let effectPassState=null,typePassState=null,lexerPassState=null,parserPassState=null,parserLargePassState=null,refinementPassState=null;
  const limits = Object.freeze({
    source: 65536, tokens: 16000, list: 4096, text: 16384, depth: 100,
    steps: 500000, cases: 10000, output: 65536, data: 1000000
  });
  class IronError extends Error {
    constructor(code, pos, message) {
      super(message);
      this.info = {code, line: pos?.line || 1, column: pos?.column || 1, message};
    }
  }
  function fail(code, pos, message,fix) {
    const err = new IronError(code,pos,message);
    if (fix) err.info.fix = fix;
    throw err;
  }
  const keywords = new Set('input let fn gate need else verify guard emit if for in and or not true false use as pub needs kernel edit set mode move ensure'.split(' '));
  const precedence = {or:1, and:2, '==':3, '!=':3, in:3, '<':4, '<=':4, '>':4, '>=':4,
                      '+':5, '-':5, '*':6, '/':6, '%':6};
  function lex(source) {
    if (typeof source !== 'string') fail('SOURCE', null, 'Expected IRON source text.');
    if (source.length > limits.source) fail('LIMIT', null, 'Source exceeds 65,536 characters.');
    // All token shapes start at the current cursor, including discarded whitespace.
    const re = /\s+|#[^\n]*|\/\/[^\n]*|"(?:[^"\\\r\n]|\\.)*"|[0-9]+|[A-Za-z_]\w*|==|!=|->|\.\.|\.|@|>=|<=|[-+*\/%()[\]{},:;=<>^]/y;
    const out = [];
    let line = 1, column = 1, at = 0;
    while (at < source.length) {
      const pos = {line, column, offset:at};
      const match = re.exec(source);
      if (!match) fail('LEX', pos, source[at] === '"' ? 'Unclosed string.' : 'Unexpected character '+JSON.stringify(source[at])+'.');
      const value = match[0];
      at += value.length;
      const lines = value.split('\n');
      line += lines.length - 1;
      column = lines.length === 1 ? column + value.length : lines.at(-1).length + 1;
      if (/^\s|^#|^\/\//.test(value)) continue;
      const kind = /^\d/.test(value) ? 'int' : value.startsWith('"') ? 'text' :
        /^[A-Za-z_]/.test(value) && !keywords.has(value) ? 'id' : 'symbol';
      out.push({...pos, kind, value});
      if (out.length > limits.tokens) fail('LIMIT', pos, 'Too many tokens.');
    }
    out.push({line, column, offset:at, value:'<end>', kind:'end'});
    return out;
  }

  // Node full compilation consumes guest lexical rows after exact independent
  // parity. Browser, editor-only and private bootstrap paths retain host lex.
  function closeLex(source,bootstrap) {
    if(typeof source!=='string'||source.length>limits.source) return {tokens:lex(source)};
    const fallback=reason=>({tokens:lex(source),lexPass:{engine:'host',pass:'lexical-tokenization',reason}});
    if(bootstrap)return fallback('private-bootstrap');
    if(!selfHostedLexer)return fallback('browser-host-fallback');
    let expected,expectedError;
    try{expected=lex(source);}catch(err){if(!(err instanceof IronError))throw err;expectedError=err.info;}
    let decoded,receipt;
    try{
      if(source.length>selfHostedLexer.MAX_UNITS){
        const result=selfHostedLexer.scanWasm(source);
        decoded=selfHostedLexer.decode(source,result.rows);
        const equal=expectedError?JSON.stringify(decoded.error)===JSON.stringify(expectedError):
          !decoded.error&&JSON.stringify(decoded.tokens)===JSON.stringify(expected);
        if(!equal)throw Error('IRON WASM lexer disagrees with independent host tokenization.');
        receipt={engine:'IRON-WASM',pass:'lexical-tokenization',source:'std/lexer-wasm.iron',
          sourceSha256:result.sourceSha256,moduleSha256:result.moduleSha256,compilerSha256:result.compilerSha256,
          validatedAgainst:'host-lexer',committed:true,utf16Units:source.length,tokens:decoded.tokens.length};
      }else{
      const guest=selfHostedLexer.source();
      if(!lexerPassState||lexerPassState.sha256!==guest.sha256){
        const compiled=compile(guest.text,{[effectBootstrap]:true});
        for(const d of compiled.program)walk(d,n=>{if(n.operation)throw Error('Self-hosted lexer must have no host effects.');});
        if(Object.values(compiled.effects).some(row=>row.length))throw Error('Self-hosted lexer must be pure.');
        lexerPassState={sha256:guest.sha256,compiled,cache:new Map()};
      }
      const {cache,compiled:{functions,program:passProgram}}=lexerPassState;
      let result=cache.get(source);
      if(!result){
        const report={status:'error',checks:[],gates:[],output:[],steps:0};
        const runtime=new Runtime(functions,report,{});
        runtime.run(passProgram,selfHostedLexer.input(source),'run',false);
        if(report.status!=='ok'||report.output.length!==1||report.checks.length!==1||!report.checks[0].passed)
          throw Error('IRON lexer did not complete and verify source bounds.');
        result={rows:report.output[0].map(row=>Object.freeze(row.slice())),steps:report.steps};
      }
      decoded=selfHostedLexer.decode(source,result.rows);
      const equal=expectedError?JSON.stringify(decoded.error)===JSON.stringify(expectedError):
        !decoded.error&&JSON.stringify(decoded.tokens)===JSON.stringify(expected);
      if(!equal)throw Error('IRON lexer disagrees with independent host tokenization.');
      if(!cache.has(source)){
        if(cache.size>=128)cache.delete(cache.keys().next().value);
        cache.set(source,result);
      }
      receipt={engine:'IRON',pass:'lexical-tokenization',source:'std/lexer-pass.iron',sourceSha256:guest.sha256,
        validatedAgainst:'host-lexer',committed:true,utf16Units:source.length,tokens:decoded.tokens.length,steps:result.steps};
      }
    }catch(err){fail('LEX_PASS',null,'Self-hosted lexer withheld: '+err.message);}
    if(decoded.error)fail(decoded.error.code,decoded.error,decoded.error.message);
    return {tokens:decoded.tokens,lexPass:receipt};
  }

  // Guest parser structure is calculated directly from verified guest token
  // text/kinds. The incumbent parser is an independent oracle for exact AST
  // equality, including every token position and top-level span.
  function closeParser(program,lexical,bootstrap) {
    const fallback=reason=>({engine:'host',pass:'declaration-expression-parser',reason});
    if(bootstrap)return fallback('private-bootstrap');
    if(!selfHostedParser)return fallback('browser-host-fallback');
    if(!lexical?.tokens)return fallback('outside-guest-lexer-bound');
    const {tokens}=lexical,lexerEngine=lexical.lexPass?.engine||'host';
    const guestLex=lexerEngine==='IRON'||lexerEngine==='IRON-WASM';
    const small=guestLex&&tokens.length<=selfHostedParser.MAX_TOKENS;
    const reason=small?selfHostedParser.eligibility(tokens):selfHostedParser.streamEligibility(tokens,program);
    if(reason)return fallback(reason);
    try{
      const base=selfHostedParser.source();
      // Separate compiler-only state: wide declarations use exactly the
      // same grammar and a larger input guard, never the portable VM or
      // an ordinary recursive compiler call.
      const stateFor=large=>{
        const guest=large?selfHostedParser.largeSource():base;
        if(large&&guest.baseSha256!==base.sha256)throw Error('Parser source changed during compilation.');
        let state=large?parserLargePassState:parserPassState;
        if(!state||state.sha256!==guest.sha256){
          const compiled=compile(guest.text,{[effectBootstrap]:true});
          for(const d of compiled.program)walk(d,n=>{if(n.operation)throw Error('Self-hosted parser must have no host effects.');});
          if(Object.values(compiled.effects).some(row=>row.length))throw Error('Self-hosted parser must be pure.');
          state={sha256:guest.sha256,compiled,cache:new Map()};
          if(large)parserLargePassState=state;else parserPassState=state;
        }
        return state;
      };
      const runGuest=(inputs,large=false)=>{
        const {cache,compiled:{functions,program:passProgram}}=stateFor(large);
        const key=JSON.stringify(inputs);let result=cache.get(key);
        if(!result){
          const report={status:'error',checks:[],gates:[],output:[],steps:0};
          const runtime=new Runtime(functions,report,large?{[parserCompilerData]:true}:{});
          runtime.run(passProgram,inputs,'run',false);
          if(report.status!=='ok'||report.output.length!==1||report.checks.length!==1||!report.checks[0].passed)
            throw Error('IRON parser did not complete and verify token bounds.');
          result={rows:report.output[0].map(row=>Object.freeze(row.slice())),steps:report.steps,
            dataCharged:(large?selfHostedParser.MAX_COMPILER_DATA:limits.data)-runtime.remaining};
        }
        return {cache,key,result};
      };
      const remember=(cache,key,result)=>{if(!cache.has(key)){if(cache.size>=128)cache.delete(cache.keys().next().value);cache.set(key,result);}};
      let decoded,steps=0,rows=0,windows=0,wideWindows=0,wideData=0,wideSteps=0;
      if(small){
        const {cache,key,result}=runGuest(selfHostedParser.input(tokens));
        decoded=selfHostedParser.decode(tokens,result.rows);
        steps=result.steps;rows=result.rows.length-1;
        if(!decoded.accepted||JSON.stringify(decoded.program)!==JSON.stringify(program))throw Error('IRON parser disagrees with independent host AST.');
        remember(cache,key,result);
      }else{
        const declarations=[];let cursor=0;
        while(cursor<tokens.length-1){
          const wide=program[declarations.length]?.tokenCount>selfHostedParser.MAX_DECLARATION_TOKENS;
          const window=selfHostedParser.window(tokens,cursor,wide);
          let run;
          try{run=runGuest(window.inputs,wide);}
          catch(err){
            // An expanded declaration may exhaust the unchanged private
            // interpreter resource budget. The original 47-token envelope
            // must still succeed; wrong/malformed guest AST never falls back.
            if(err instanceof IronError&&err.info.code==='LIMIT'&&program[declarations.length]?.tokenCount>=selfHostedParser.MAX_TOKENS)
              return fallback('guest-declaration-resource-limit');
            throw err;
          }
          const {cache,key,result}=run;
          const part=selfHostedParser.decodeWindow(window,result.rows);
          cursor+=part.consumed;steps+=result.steps;rows+=result.rows.length-1;windows++;
          if(wide){wideWindows++;wideData=Math.max(wideData,result.dataCharged);wideSteps=Math.max(wideSteps,result.steps);}
          for(const d of part.program)declarations.push(d);
          // Verify each complete prefix against the independent oracle before
          // caching; a final exact whole-AST comparison is also mandatory.
          const end=declarations.length,start=end-part.program.length;
          if(JSON.stringify(part.program)!==JSON.stringify(program.slice(start,end)))throw Error('IRON parser disagrees with independent host AST.');
          remember(cache,key,result);
        }
        decoded={accepted:true,program:declarations};
        if(cursor!==tokens.length-1||JSON.stringify(decoded.program)!==JSON.stringify(program))throw Error('IRON parser disagrees with independent host AST.');
      }
      // Commit only the complete, independently decoded guest AST.
      program.splice(0,program.length,...decoded.program);
      const receipt={engine:'IRON',pass:'declaration-expression-parser',source:'std/parser-pass.iron',sourceSha256:base.sha256,
        validatedAgainst:'host-parser',committed:true,tokens:tokens.length,rows,declarations:program.length,steps};
      if(!small)Object.assign(receipt,{streamed:true,windows,windowTokens:wideWindows?selfHostedParser.MAX_LARGE_STREAM_TOKENS:selfHostedParser.MAX_STREAM_TOKENS,lexicalEngine:lexerEngine});
      if(wideWindows)Object.assign(receipt,{largeWindows:wideWindows,largeSourceSha256:parserLargePassState.sha256,profile:'bounded-compiler-large-declaration',compilerDataBudget:selfHostedParser.MAX_COMPILER_DATA,peakLargeWindowData:wideData,peakLargeWindowSteps:wideSteps});
      return receipt;
    }catch(err){fail('PARSE_PASS',null,'Self-hosted parser withheld: '+err.message);}
  }

  class Parser {
    constructor(tokens) { this.tokens = tokens; this.i = 0; this.depth = 0; }
    get head() { return this.tokens[this.i]; }
    take(v) { if (this.head.value === v) return this.tokens[this.i++]; }
    want(v) { return this.take(v) || this.expected(JSON.stringify(v)); }
    expected(label) { fail('SYNTAX', this.head, 'Expected '+label+', got '+this.head.value+'.'); }
    id() { if (this.head.kind !== 'id' && this.head.value!=='input') this.expected('a name'); return this.tokens[this.i++]; }
    series(end, read) {
      const arr = [];
      if (!this.take(end)) {
        do { arr.push(read()); } while (this.take(',') && this.head.value !== end);
        this.want(end);
      }
      return arr;
    }
    type(depth=0) {
      if (this.take('[')) {
        if (depth >= 8) fail('LIMIT', this.head, 'Type nested too deeply.');
        const item = this.type(depth+1);
        this.want(']');
        return '['+item+']';
      }
      const t = this.id();
      if (!['Bool','Int','Text','Decision','Py'].includes(t.value)) fail('TYPE',t,'Unknown type '+t.value+'.');
      return t.value;
    }
    bounds(type) {
      if (type !== 'Int' || !this.take('[')) return null;
      const integer = ()=>{
        const sign = this.take('-') ? -1 : 1;
        if (this.head.kind !== 'int') this.expected('an integer bound');
        return sign * this.literal().value;
      };
      const lo = integer(); this.want('..'); const hi = integer(); this.want(']');
      if (lo > hi) fail('RANGE',this.head,'Lower bound exceeds upper bound.');
      return [lo,hi];
    }
    path() {
      let v = this.id().value;
      while (this.take('.')) v += '.'+this.id().value;
      return v;
    }
    binding() {
      const pos = this.id();
      const type = this.take(':') ? this.type() : null;
      this.want('=');
      const moved = this.take('move') ? this.id() : null;
      const expr = moved ? {kind:'var',name:moved.value,pos:moved} : this.expr();
      this.take(';');
      return {kind:'let',name:pos.value,pos,type,expr,moved};
    }
    block() {
      const pos = this.want('{'), lets = [];
      while (this.take('let')) lets.push(this.binding());
      const result = this.expr();
      this.take(';'); this.want('}');
      return {kind:'block',pos,lets,result};
    }
    literal() {
      const pos = this.tokens[this.i++];
      let value;
      if (pos.kind === 'text') {
        try { value = JSON.parse(pos.value); }
        catch { fail('LEX',pos,'Invalid escape in string. Use JSON escapes.'); }
        if (value.length > limits.text) fail('LIMIT',pos,'Text too long.');
      } else if (pos.kind === 'int') {
        value = Number(pos.value);
        if (!Number.isSafeInteger(value)) fail('RANGE',pos,'Integer is outside the safe range.');
      } else value = pos.value === 'true';
      return {kind:'literal',pos,value};
    }
    prefix() {
      const pos = this.head;
      if (['text','int'].includes(pos.kind) || ['true','false'].includes(pos.value)) return this.literal();
      if (this.take('(')) { const inner = this.expr(); this.want(')'); return inner; }
      if (this.take('not') || this.take('-')) return {kind:'unary',pos,op:pos.value,arg:this.expr(7)};
      if (this.take('edit')) {
        const original = this.id(); this.want('as'); const loan = this.id();
        this.want('{');
        const writes = [];
        do {
          this.want('set'); const dest = this.id();
          if (dest.value !== loan.value) fail('LOAN',dest,'Only '+loan.value+' owns this edit.');
          this.want('['); const index = this.expr(); this.want(']'); this.want('=');
          writes.push({pos:dest,index,expr:this.expr()}); this.take(';');
        } while (this.head.value === 'set');
        this.want('}');
        return {kind:'edit',pos,original,loan,writes};
      }
      if (this.take('if')) {
        const cond = this.expr(), yes = this.block();
        this.want('else');
        return {kind:'if',pos,cond,yes,no:this.block()};
      }
      if (this.take('[')) {
        if (this.take(']')) return {kind:'list',pos,items:[]};
        const first = this.expr();
        if (this.take('for')) {
          const item = this.id(); this.want('in');
          const from = this.expr(), cond = this.take('if') ? this.expr() : null;
          this.want(']');
          return {kind:'map',pos,item,from,cond,body:first};
        }
        const items = [first];
        while (this.take(',') && this.head.value !== ']') items.push(this.expr());
        this.want(']');
        return {kind:'list',pos,items};
      }
      const name = this.id().value;
      if (this.take('(')) return {kind:'call',pos,name,args:this.series(')',()=>this.expr())};
      return {kind:'var',pos,name};
    }
    expr(min=1) {
      if (++this.depth > limits.depth) fail('LIMIT',this.head,'Expression nested too deeply.');
      let node = this.prefix();
      while (Object.hasOwn(precedence,this.head.value) && precedence[this.head.value] >= min) {
        const pos = this.tokens[this.i++], op = pos.value;
        node = {kind:'binary',pos,op,left:node,right:this.expr(precedence[op]+1)};
      }
      --this.depth;
      return node;
    }
    obligation() {
      const pos=this.want('ensure');
      const term=()=>{
        if(this.head.kind==='int'||this.head.value==='-'){
          const sign=this.take('-')?-1:1;
          if(this.head.kind!=='int')this.expected('an integer');
          return {constant:sign*this.literal().value};
        }
        const name=this.id().value,length=!!this.take('.');
        if(length)this.want('len');
        return {name,length};
      };
      const left=term(),op=this.head.value;
      if(!['>=','>','<=','<','==','!='].includes(op))this.expected('a comparison');
      this.i++;const right=term();this.take(';');return {pos,left,op,right};
    }
    definition(kind, exported=false) {
      const pos = this.id(), name = pos.value;
      this.want('(');
      const args = this.series(')',()=>{
        const arg = this.id(); this.want(':');
        const type = this.type(); return {name:arg.value,pos:arg,type,bounds:this.bounds(type)};
      });
      if (kind === 'fn' || kind === 'kernel') {
        this.want('->');
        const type = this.type(), bounds = this.bounds(type);
        const contract = this.head;
        const needs = this.take('needs') ? (this.want('{'),this.series('}',()=>this.path())) : null;
        const endContract=this.head.offset,ensures=[];
        while(this.head.value==='ensure')ensures.push(this.obligation());
        const body = this.block();
        return {kind,pos,name,args,type,bounds,body,exported,needs,contract,endContract,ensures};
      }
      this.want('{');
      const rules = [];
      do {
        const at = this.want('need'), cond = this.expr();
        this.want('else');
        const reason = this.expr(); this.take(';');
        rules.push({pos:at,cond,reason});
      } while (this.head.value === 'need');
      this.want('}');
      return {kind,pos,name,args,type:'Decision',rules};
    }
    statement() {
      const pos = this.head, kind = pos.value;
      if(this.head.value==='@'){
        const budgets={};
        while(this.take('@')){
          const name=this.id().value;
          if(Object.hasOwn(budgets,name))fail('BUDGET',pos,'Duplicate budget.');
          if(name==='max_alloc'||name==='max_time'){
            this.want('(');
            if(this.head.kind!=='int')this.expected('a nonnegative integer');
            budgets[name]=this.literal().value;this.want(')');
          }else if(name==='complexity'){
            this.want('(');this.want('O');this.want('(');
            let term;
            if(this.take('1'))term='1';
            else {
              this.want('n');term='n';
              if(this.take('log')){this.want('n');term='n log n';}
              else if(this.take('^')){
                if(this.head.kind!=='int')this.expected('a positive polynomial degree');
                const degree=this.literal().value;
                if(degree<1||degree>16)fail('BUDGET',pos,'Complexity degree must be 1 through 16.');
                term=degree===1?'n':'n^'+degree;
              }else if(this.take('*')){
                let degree=2;this.want('n');
                while(this.take('*')){this.want('n');degree++;}
                if(degree>16)fail('BUDGET',pos,'Complexity degree must be 1 through 16.');
                term='n^'+degree;
              }
            }
            this.want(')');this.want(')');budgets[name]=term;
          }else if(name==='no_blocking_io')budgets[name]=true;
          else fail('BUDGET',pos,'Unknown budget '+name+'.');
        }
        const pub=!!this.take('pub');
        const k=this.take('kernel')?'kernel':this.want('fn').value;
        return {...this.definition(k,pub),budgets};
      }
      if (this.take('mode')) return {kind,pos,name:this.id().value};
      if (this.take('use')) {
        const path = this.path();
        const name = this.take('as') ? this.id().value : path.split('.').at(-1);
        return {kind,pos,path,name};
      }
      if (this.take('pub')) { this.want('fn'); return this.definition('fn',true); }
      if (this.take('kernel')) return this.definition('kernel');
      if (this.take('let')) return this.binding();
      if (this.take('fn') || this.take('gate')) return this.definition(kind);
      if (this.take('input')) {
        const arg = this.id(); this.want(':');
        const type = this.type(), bounds = this.bounds(type), expr = this.take('=') ? this.expr() : null;
        return {kind,pos:arg,name:arg.value,type,bounds,expr};
      }
      if (this.take('verify')) {
        if (this.head.kind !== 'text') this.expected('a quoted check name');
        const label = this.literal().value, domains = [];
        if (this.take('for')) {
          do {
            const id = this.id(); this.want('in');
            domains.push({pos:id,name:id.value,expr:this.expr()});
          } while (this.take(','));
        }
        return {kind,pos,label,domains,body:this.block()};
      }
      if (this.take('guard') || this.take('emit')) return {kind,pos,expr:this.expr()};
      this.expected('input, let, fn, gate, verify, guard or emit');
    }
    program() {
      const lines = [];
      while (this.head.kind !== 'end') { const tokenStart=this.i, start = this.head.offset, d = this.statement();
        this.take(';'); const last = this.tokens[this.i-1];
        d.span = [start,last.offset+last.value.length]; d.tokenCount=this.i-tokenStart; lines.push(d); }
      if (!lines.length) this.expected('a program');
      return lines;
    }
  }

  const scalar = t => ['Int','Bool','Text'].includes(t);
  const listOf = t => '['+t+']';
  const isList = t => t?.startsWith('[');
  const itemOf = t => t.slice(1,-1);
  const primitive = v => ({number:'Int',boolean:'Bool',string:'Text'})[typeof v];
  const builtins = new Map(Object.entries({
    number:['Text','Int'], trimEnd:['Text','Text'], width:['Text','Int'], starts:['Text','Text','Bool'], len:['[T]','Int'], unique:['[S]','[S]'], sum:['[Int]','Int'],
    all:['[Bool]','Bool'], any:['[Bool]','Bool'], at:['[T]','Int','T'],
    range:['Int','Int','[Int]'], join:['[Text]','Text','Text'],
    min:['Int','Int','Int'], max:['Int','Int','Int'], abs:['Int','Int'],
    str:['S','Text'], allowed:['Decision','Bool'], reasons:['Decision','[Text]']
  }));
  function matchType(actual, expected, pos) {
    if (expected && actual !== expected) {
      let fix;
      if (actual==='Text' && pos.kind==='text') {
        const v = JSON.parse(pos.value);
        if ((expected==='Bool' && ['true','false'].includes(v)) ||
            (expected==='Int' && /^-?(0|[1-9][0-9]*)$/.test(v) && Number.isSafeInteger(Number(v)))) {
          fix = {kind:'convert-literal',node:'literal',start:pos.offset,end:pos.offset+pos.value.length,text:v};
        }
      }
      fail('TYPE',pos,'Expected '+expected+', found '+actual+'.',fix);
    }
    return actual;
  }
  function bind(env, name, type, pos) {
    if (env.has(name)) fail('DUPLICATE',pos,'Name '+name+' is already in use here.');
    env.set(name,type);
  }
  class Checker {
    constructor(externals=[],enableResolver=false) {
      this.functions = new Map(externals.map(d=>[d.name,d])); this.imports = new Map();
      this.enableResolver=enableResolver&&!!selfHostedResolver;this.resolution=null;this.resolverImplementation=null;this.ownershipImplementation=null;
      this.resolverStats={engine:'host',pass:'lexical-names',functions:0,events:0,adoptedUses:0,calls:0,cachedFunctions:0,fallback:{}};
      this.ownershipStats={engine:'host',pass:'lexical-ownership',functions:0,events:0,adoptedUses:0,adoptedMoves:0,adoptedEdits:0,calls:0,cachedFunctions:0,fallback:{}};
      this.globalNamespace=null;
      this.globalStats={engine:'host',pass:'global-names',reason:enableResolver?'browser-host-fallback':'frontend-or-private-bootstrap'};
    }
    startGlobal() {
      if(!this.enableResolver||!selfHostedGlobal)return;
      try{
        this.globalNamespace=new selfHostedGlobal.Namespace();
        for(const [name,signature] of builtins)this.globalNamespace.bind(name,'builtin',signature,true,true);
        for(const name of keywords)this.globalNamespace.bind(name,'keyword',null,!builtins.has(name),true);
        this.globalStats=this.globalNamespace.stats;
      }catch(err){fail('GLOBAL_PASS',null,'Self-hosted global namespace withheld: '+err.message);}
    }
    globalValue(method,pos,...args) {
      if(!this.globalNamespace)return method==='readValue'?args[2]:method==='moveValue'?args[1]:undefined;
      try{return this.globalNamespace[method](...args);}
      catch(err){fail('GLOBAL_PASS',pos,'Self-hosted global value withheld: '+err.message);}
    }
    registerGlobal(name,kind,row,allowed,pos) {
      if(!this.globalNamespace)return;
      try{this.globalNamespace.bind(name,kind,row,allowed);}
      catch(err){fail('GLOBAL_PASS',pos,'Self-hosted global registration withheld: '+err.message);}
    }
    resolveCall(name,pos) {
      const imp=this.imports.get(name),f=this.functions.get(name),sig=builtins.get(name);
      if(!this.globalNamespace)return {imp,f,sig};
      try{
        const kind=imp?'import':f?f.kind:sig?'builtin':null;
        const got=this.globalNamespace.resolve(name,kind,imp||f||sig);
        // Actual signature and operation metadata come from selected guest ID.
        if(!got)return {};
        if(got.kind==='import')return {imp:got.row};
        if(got.kind==='builtin')return {sig:got.row};
        return {f:got.row};
      }catch(err){fail('GLOBAL_PASS',pos,'Self-hosted global lookup withheld: '+err.message);}
    }
    resolveKernel(name,pos) {
      const f=this.functions.get(name),kernel=f?.kind==='kernel'?f:null;
      if(!this.globalNamespace)return kernel;
      try{return this.globalNamespace.resolve(name,kernel?'kernel':null,kernel,true)?.row??null;}
      catch(err){fail('GLOBAL_PASS',pos,'Self-hosted kernel lookup withheld: '+err.message);}
    }
    resolverFallback(reason) {
      this.resolverStats.fallback[reason]=(this.resolverStats.fallback[reason]||0)+1;
    }
    ownershipFallback(reason) {this.ownershipStats.fallback[reason]=(this.ownershipStats.fallback[reason]||0)+1;}
    startOwnership(d,opts) {
      if(!selfHostedOwnership)return null;
      try {
        const tape=selfHostedOwnership.plan(d,{...opts,callBoundary:n=>{
          const f=this.functions.get(n.name),sig=f?[...f.args.map(a=>a.type),f.type]:(this.imports.get(n.name)?.sig||builtins.get(n.name)||[]);
          return opts.callBoundary(n)||sig.some(selfHostedOwnership.opaqueType);
        }});
        if(!tape.supported){this.ownershipFallback(tape.reason);return null;}
        if(this.resolverStats.functions+this.ownershipStats.functions>=selfHostedResolver.MAX_FUNCTIONS){this.ownershipFallback('program-function-limit');return null;}
        if(this.resolverStats.events+this.ownershipStats.events+tape.events.length>selfHostedResolver.MAX_TOTAL_EVENTS){this.ownershipFallback('program-event-limit');return null;}
        if(!this.ownershipImplementation)this.ownershipImplementation=selfHostedOwnership.guest();
        const result=selfHostedOwnership.checked(tape,this.ownershipImplementation);
        result.ownership=true;
        if(!result.ok)return result;
        this.resolution={ownership:true,binds:result.binds,uses:result.uses,types:new Map(),names:new Map(),moveUses:result.moveUses,editUses:result.editUses,adopted:0,moves:0,edits:0};
        Object.assign(this.ownershipStats,{engine:'IRON-WASM',validatedAgainst:'host-declaration-oracle',source:'std/ownership-pass.iron',sourceSha256:result.sourceSha256,guestSha256:result.guestSha256,compilerSha256:result.compilerSha256});
        this.ownershipStats.functions++;this.ownershipStats.events+=tape.events.length;this.ownershipStats.calls+=result.calls;
        return result;
      }catch(err){fail('OWNERSHIP_PASS',d.pos,'Self-hosted lexical ownership withheld: '+err.message);}
    }
    startResolution(d) {
      this.resolution=null;
      if(!this.enableResolver)return null;
      if(this.resolverStats.functions+this.ownershipStats.functions>=selfHostedResolver.MAX_FUNCTIONS){this.resolverFallback('program-function-limit');this.ownershipFallback('program-function-limit');return null;}
      try {
        const opts={callBoundary:n=>this.imports.get(n.name)?.effect==='Compute.Gpu'};
        const tape=selfHostedResolver.plan(d,opts);
        if(!tape.supported){this.resolverFallback(tape.reason);
          if(tape.reason==='ownership-move'||tape.reason==='ownership-edit')return this.startOwnership(d,opts);
          this.ownershipFallback(tape.reason);return null;
        }
        if(this.resolverStats.events+this.ownershipStats.events+tape.events.length>selfHostedResolver.MAX_TOTAL_EVENTS){this.resolverFallback('program-event-limit');return null;}
        if(!this.resolverImplementation)this.resolverImplementation=selfHostedResolver.guest();
        const result=selfHostedResolver.checked(tape,this.resolverImplementation);
        // Invalid names continue through the original type checker so a preceding
        // type error (or a richer lexical diagnostic) keeps its original priority.
        // If the host accepts a guest+oracle-refused function, fail closed below.
        if(!result.ok)return result;
        this.resolution={binds:result.binds,uses:result.uses,types:new Map(),adopted:0};
        Object.assign(this.resolverStats,{engine:'IRON-WASM',validatedAgainst:'host-scope-stack',source:'std/resolver.iron',
          sourceSha256:result.sourceSha256,guestSha256:result.guestSha256,compilerSha256:result.compilerSha256});
        this.resolverStats.functions++;this.resolverStats.events+=tape.events.length;this.resolverStats.calls+=result.calls;
        return result;
      }catch(err){if(err?.info?.code==='OWNERSHIP_PASS')throw err;fail('RESOLVER_PASS',d.pos,'Self-hosted lexical resolver withheld: '+err.message);}
    }
    recordBinding(node,type,pos) {
      if(!this.resolution)return;
      const id=this.resolution.binds.get(node);
      if(!id||this.resolution.types.has(id))fail(this.resolution.ownership?'OWNERSHIP_PASS':'RESOLVER_PASS',pos,'Missing or repeated validated guest binder ID.');
      this.resolution.types.set(id,type);
      if(this.resolution.ownership)this.resolution.names.set(id,node.name??node.value);
    }
    resolvedType(node,hostType) {
      if(!this.resolution)return hostType;
      const binder=this.resolution.uses.get(node),type=this.resolution.types.get(binder);
      if(typeof type!=='string'||type!==hostType)fail(this.resolution.ownership?'OWNERSHIP_PASS':'RESOLVER_PASS',node.pos??node,'Guest binder type disagreed with host lexical environment.');
      this.resolution.adopted++;
      return type; // Consume guest-selected binder ID, not the spelling lookup.
    }
    moveName(b,env) {
      if(!this.resolution?.ownership)return b.moved.value;
      const id=this.resolution.moveUses.get(b.expr),name=this.resolution.names.get(id);
      if(!id||id!==this.resolution.uses.get(b.expr)||name!==b.moved.value||!env.has(name))fail('OWNERSHIP_PASS',b.pos,'Guest move target disagreed with host available binding.');
      this.resolution.moves++;return name;
    }
    editType(node,hostType) {
      if(!this.resolution?.ownership)return hostType;
      const id=this.resolution.editUses.get(node.original),name=this.resolution.names.get(id);
      if(!id||name!==node.original.value||id!==this.resolution.uses.get(node.original))fail('OWNERSHIP_PASS',node.pos,'Guest edit source disagreed with host available binding.');
      this.resolution.edits++;return this.resolvedType(node.original,hostType);
    }
    finishResolution(result,pos) {
      if(result&&!result.ok)fail(result.ownership?'OWNERSHIP_PASS':'RESOLVER_PASS',pos,'Guest and oracle refused lexical scope but host type checker accepted it.');
      if(this.resolution){
        if(this.resolution.adopted!==result.edges.length)fail(this.resolution.ownership?'OWNERSHIP_PASS':'RESOLVER_PASS',pos,'Not all validated lexical edges were consumed.');
        if(this.resolution.ownership){
          if(this.resolution.moves!==result.moves.length||this.resolution.edits!==result.edits.length)fail('OWNERSHIP_PASS',pos,'Not all validated ownership operations were consumed.');
          this.ownershipStats.adoptedUses+=this.resolution.adopted;this.ownershipStats.adoptedMoves+=this.resolution.moves;this.ownershipStats.adoptedEdits+=this.resolution.edits;
        }else this.resolverStats.adoptedUses+=this.resolution.adopted;
      }
      this.resolution=null;
    }
    infer(node, env, hint=null, depth=0) {
      const {pos,kind,name} = node;
      if (depth > limits.depth) fail('LIMIT',pos,'Expression too deep.');
      const infer = (n,t=null,e=env)=>this.infer(n,e,t,depth+1);
      let type;
      switch (kind) {
        case 'literal': type = primitive(node.value); break;
        case 'var': {
          const globalType=this.globalValue('readValue',pos,env,name,env.get(name));
          if (!env.has(name) && env.has('@moved:'+name)) {
            const origin=env.get('@moved:'+name);
            fail('NAME',pos,name+' was moved into '+origin.name+' on line '+origin.line+'. Its original binding is no longer available.');
          }
          if (!env.has(name)) fail('NAME',pos,'Unknown value '+name+'. Functions and gates only see their arguments and local bindings.');
          type = this.resolvedType(node,globalType); break;
        }
        case 'edit': {
          type = this.globalValue('readValue',pos,env,node.original.value,env.get(node.original.value));
          if (!isList(type) || !scalar(itemOf(type))) fail('LOAN',pos,'edit expects a list of scalar values.');
          if (env.has(node.loan.value)) fail('LOAN',node.loan,'The edit name must be fresh.');
          type=this.editType(node,type);
          for (const w of node.writes) { infer(w.index,'Int'); infer(w.expr,itemOf(type)); }
          break;
        }
        case 'list': {
          if (node.items.length > limits.list) fail('LIMIT',pos,'Too many items in list.');
          let t = isList(hint) ? itemOf(hint) : null;
          for (const item of node.items) t = infer(item,t);
          if (!t) fail('TYPE',pos,'Give the empty list a type, e.g. let votes: [Text] = [].');
          type = listOf(t); break;
        }
        case 'map': {
          const from = infer(node.from);
          if (!isList(from)) fail('TYPE',node.from.pos,'A comprehension needs a list.');
          const local = new Map(env);
          this.globalValue('cloneValues',pos,env,local);
          this.globalValue('bindValue',node.item,local,node.item.value,itemOf(from));
          bind(local,node.item.value,itemOf(from),node.item);
          this.recordBinding(node.item,itemOf(from),node.item);
          if (node.cond) infer(node.cond,'Bool',local);
          type = listOf(infer(node.body,isList(hint)?itemOf(hint):null,local));
          break;
        }
        case 'block': {
          const local = new Map(env);
          this.globalValue('cloneValues',pos,env,local);
          for (const b of node.lets) {
            const type = infer(b.expr,b.type,local);
            if (b.moved) {
              const name=this.globalValue('moveValue',b.pos,local,this.moveName(b,local));local.delete(name);local.set('@moved:'+name,{line:b.pos.line,name:b.name});
            }
            this.globalValue('bindValue',b.pos,local,b.name,type);
            bind(local,b.name,type,b.pos);
            this.recordBinding(b,type,b.pos);
          }
          type = infer(node.result,hint,local); break;
        }
        case 'if':
          infer(node.cond,'Bool'); type = infer(node.yes,hint); infer(node.no,type); break;
        case 'unary':
          type = infer(node.arg,node.op === 'not' ? 'Bool' : 'Int'); break;
        case 'binary': {
          const {op,left,right} = node;
          if (op === 'and' || op === 'or') {
            infer(left,'Bool'); infer(right,'Bool'); type = 'Bool';
          } else if (['==','!=','in'].includes(op)) {
            const t = infer(left);
            if (!scalar(t)) fail('TYPE',left.pos,'Use '+op+' with a scalar on the left.');
            infer(right,op === 'in'?listOf(t):t); type = 'Bool';
          } else if (op === '+') {
            type = infer(left);
            if (type !== 'Text' && type !== 'Int' && !isList(type)) fail('TYPE',left.pos,'+ expects numbers, strings or lists.');
            infer(right,type);
          } else {
            infer(left,'Int'); infer(right,'Int');
            type = ['<','<=','>','>='].includes(op)?'Bool':'Int';
          }
          break;
        }
        case 'call': {
          const {imp,f,sig}=this.resolveCall(name,pos);
          if (imp) {
            node.operation = imp.path;
            if (imp.effect === 'Compute.Gpu') {
              const k = node.args[0];
              if (node.args.length !== 2 || k.kind !== 'var' || !this.resolveKernel(k.name,k.pos))
                fail('TYPE',pos,'Expected a kernel name and an integer list.');
              infer(node.args[1],'[Int]'); type = '[Int]'; break;
            }
          }
          const signature = f ? [...f.args.map(a=>a.type),f.type] : (imp?.sig || sig);
          if (!signature) fail('NAME',pos,'Unknown function '+name+'.');
          if (node.args.length !== signature.length-1) fail('ARITY',pos,name+' expects '+(signature.length-1)+' argument(s).');
          let generic;
          node.args.forEach((arg,i)=>{
            const t = signature[i];
            if (t === 'S') {
              if (!scalar(infer(arg))) fail('TYPE',arg.pos,name+' expects a scalar.');
            } else if (t === '[T]' || t === '[S]') {
              const actual = infer(arg);
              if (!isList(actual)) fail('TYPE',arg.pos,name+' expects a list.');
              generic = itemOf(actual);
              if (t === '[S]' && !scalar(generic)) fail('TYPE',arg.pos,name+' expects a list of scalar values.');
            } else infer(arg,t);
          });
          type = signature.at(-1);
          if (type === 'T') type = generic;
          if (type === '[S]') type = listOf(generic);
          break;
        }
        default: fail('INTERNAL',pos,'Unknown expression.');
      }
      if (type.length > 64) fail('LIMIT',pos,'Inferred type too deep.');
      node.type = matchType(type,hint,pos);
      return type;
    }
    check(program,cache,source,stats) {
      const programHasBudgets = program.some(d=>d.budgets);
      const globals = new Map(), labels = new Set(), topNames = new Set();
      this.startGlobal();
      this.globalValue('startValues',null,globals);
      for (const d of program) if (d.kind === 'use') {
        if (!operations.has(d.path)) fail('IMPORT',d.pos,'Unknown service '+d.path+'.');
        const aliasReserved=builtins.has(d.name)||keywords.has(d.name)||this.functions.has(d.name);
        const row={...operations.get(d.path),path:d.path};
        this.registerGlobal(d.name,'import',row,!aliasReserved&&!this.imports.has(d.name),d.pos);
        if (aliasReserved) fail('IMPORT',d.pos,'Use a fresh local alias.');
        bind(this.imports,d.name,row,d.pos);
      }
      for (const d of program) if (definition(d)) {
        const reserved=builtins.has(d.name)||this.imports.has(d.name);
        this.registerGlobal(d.name,d.kind,d,!reserved&&!this.functions.has(d.name),d.pos);
        if (reserved) fail('DUPLICATE',d.pos,'Cannot redefine '+d.name+'.');
        bind(this.functions,d.name,d,d.pos);
      }
      for (const d of program) {
        if (d.kind === 'use' || d.kind === 'mode') continue;
        if (definition(d)) {
          const key = cache && queryKey(d,source,this.functions,this.imports);
          if (cache && !programHasBudgets && cache.get(d.name) === key) { stats.reused++; if(this.enableResolver){this.resolverStats.cachedFunctions++;this.ownershipStats.cachedFunctions++;}if(this.globalNamespace)this.globalStats.cachedFunctions++; continue; }
          stats.checked++;
          const resolved=this.startResolution(d);
          const local = new Map();
          for (const a of d.args) {bind(local,a.name,a.type,a.pos);this.recordBinding(a,a.type,a.pos);}
          if (d.body) this.infer(d.body,local,d.type);
          else for (const r of d.rules) {
            this.infer(r.cond,local,'Bool'); this.infer(r.reason,local,'Text');
          }
          this.finishResolution(resolved,d.pos);
          if (cache) cache.set(d.name,key);
        } else if (d.kind === 'input' || d.kind === 'let') {
          this.globalValue('top',d.pos,d.name,topNames.has(d.name));
          if (topNames.has(d.name)) fail('DUPLICATE',d.pos,'Top-level name already used.');
          topNames.add(d.name);
          if (d.kind === 'input' && /Decision|Py/.test(d.type)) fail('TYPE',d.pos,'Inputs cannot supply decisions or Python handles.');
          const type = d.expr ? this.infer(d.expr,globals,d.type) : d.type;
          if (d.moved) {
            const name=this.globalValue('moveValue',d.pos,globals,d.moved.value);globals.delete(name);globals.set('@moved:'+name,{line:d.pos.line,name:d.name});
          }
          this.globalValue('bindValue',d.pos,globals,d.name,type);
          bind(globals,d.name,type,d.pos);
        } else if (d.kind === 'verify') {
          if (!d.label.trim() || labels.has(d.label)) fail('DUPLICATE',d.pos,'Give each check a unique, nonempty name.');
          labels.add(d.label);
          const local = new Map(globals);
          this.globalValue('cloneValues',d.pos,globals,local);
          for (const dom of d.domains) {
            const t = this.infer(dom.expr,globals);
            if (!isList(t)) fail('TYPE',dom.pos,'Verification needs a list of cases.');
            this.globalValue('bindValue',dom.pos,local,dom.name,itemOf(t));
            bind(local,dom.name,itemOf(t),dom.pos);
          }
          this.infer(d.body,local,'Bool');
        } else this.infer(d.expr,globals,d.kind === 'guard'?'Decision':null);
      }
      return this.functions;
    }
  }

  const operations = new Map([
    ['Native.mixed',{effect:'Native',sig:['Text','[Text]','Int']}],
    ['Net.post',{effect:'Net',sig:['Text','Text','Text']}],
    ['Net.websocket',{effect:'Net',sig:['Text','Text','Text']}],
    ['SQLite.query',{effect:'SQLite',sig:['Text','Text','Text']}],
    ['SQLite.exec',{effect:'SQLite',sig:['Text','Text','Int']}],
    ['Json.parse',{effect:'Json',sig:['Text','Text']}],
    ['Json.get',{effect:'Json',sig:['Text','Text','Text']}],
    ['Json.getInt',{effect:'Json',sig:['Text','Text','Int']}],
    ['Json.getText',{effect:'Json',sig:['Text','Text','Text']}],
    ['Json.getBool',{effect:'Json',sig:['Text','Text','Bool']}],
    ['Json.encodeText',{effect:'Json',sig:['Text','Text']}],
    ['Heap.alloc',{effect:'Heap',sig:['Text','Text']}],
    ['Heap.read',{effect:'Heap',sig:['Text','Text']}],
    ['Heap.root',{effect:'Heap',sig:['Text','Bool']}],
    ['Heap.unroot',{effect:'Heap',sig:['Text','Bool']}],
    ['Heap.store',{effect:'Heap',sig:['Text','Text','Bool']}],
    ['Heap.link',{effect:'Heap',sig:['Text','Text','Text','Bool']}],
    ['Heap.unlink',{effect:'Heap',sig:['Text','Text','Bool']}],
    ['Heap.has',{effect:'Heap',sig:['Text','Text','Bool']}],
    ['Heap.edge',{effect:'Heap',sig:['Text','Text','Text']}],
    ['Heap.count',{effect:'Heap',sig:['Text','Int']}],
    ['Heap.adopt',{effect:'Heap',sig:['Text','Text','Text','Bool']}],
    ['Heap.detach',{effect:'Heap',sig:['Text','Text','Text']}],
    ['Heap.snapshot',{effect:'Heap',sig:['Text','Text']}],
    ['Heap.snapshotRead',{effect:'Heap',sig:['Text','Text']}],
    ['Heap.commit',{effect:'Heap',sig:['Text','Text','Bool']}],
    ['Heap.cancel',{effect:'Heap',sig:['Text','Bool']}],
    ['Heap.collect',{effect:'Heap',sig:['Int']}],
    ['Heap.stats',{effect:'Heap',sig:['[Int]']}],
    ['Native.string',{effect:'Native',sig:['Text','Text','Int']}],
    ['Native.record',{effect:'Native',sig:['Text','[Int]','Int']}],
    ['Native.callback',{effect:'Native',sig:['Text','Int','Text','Int']}],
    ['SQLite.count',{effect:'SQLite',sig:['Text','Int']}],
    ['Native.call',{effect:'Native',sig:['Text','[Int]','Int']}],
    ['Python.module',{effect:'Python',sig:['Text','Py']}],
    ['Python.invoke',{effect:'Python',sig:['Py','Text','Text','Py']}],
    ['Python.json',{effect:'Python',sig:['Py','Text']}],
    ['Python.call',{effect:'Python',sig:['Py','Text','[Int]','Py']}],
    ['Python.apply',{effect:'Python',sig:['Py','Text','Py','Py']}],
    ['Python.attr',{effect:'Python',sig:['Py','Text','Py']}],
    ['Python.integer',{effect:'Python',sig:['Py','Int']}],
    ['Python.text',{effect:'Python',sig:['Py','Text']}],
    ['Python.values',{effect:'Python',sig:['Py','[Int]']}],
    ['Clock.now',{effect:'Clock',sig:['Int']}],
    ['Random.draw',{effect:'Random',sig:['Int','Int']}],
    ['Fs.read',{effect:'Fs',sig:['Text','Text']}],
    ['Net.get',{effect:'Net',sig:['Text','Text']}],
    ['std.gpu.map',{effect:'Compute.Gpu',sig:['kernel','[Int]','[Int]']}],
    ['Compute.Gpu.map',{effect:'Compute.Gpu',sig:['kernel','[Int]','[Int]']}]
  ]);
  const definition = d=> ['fn','gate','kernel'].includes(d.kind);
  function walk(node,visit) {
    const todo = [node];
    while (todo.length) {
      const obj = todo.pop();
      if (!obj || typeof obj !== 'object') continue;
      if (obj.kind) visit(obj);
      for (const item of Object.values(obj)) if (item && typeof item === 'object') todo.push(item);
    }
  }
  // Reuse a type judgment only for identical source and matching argument and return types.
  const dependencyCache=new WeakMap();
  function queryKey(d,source,functions,imports) {
    let deps=dependencyCache.get(d);
    if(!deps){
    deps = new Set();
    walk(d,n=>{
      if (n.kind === 'call') {
        deps.add(n.name);
        if (n.args[0]?.kind==='var') deps.add(n.args[0].name);
      }
    });
    dependencyCache.set(d,deps);
    }
    return JSON.stringify([source.slice(...d.span),Array.from(deps,name=>{
      const f = functions.get(name);
      return f ? [name,f.kind,f.type,f.args.map(a=>a.type)] : [name,imports.get(name)?.path];
    })]);
  }
  function checkBound(x,range,pos) {
    if (range && (x < range[0] || x > range[1])) fail('REFINEMENT',pos,'Expected '+range.join('..')+', found '+x+'.');
    return x;
  }
  const subset = (x,y)=>x && y && x[0]>=y[0] && x[1]<=y[1];
  // Closed integer intervals. Unknown expressions stay unknown, never assumed safe.
  function interval(n,env,checkedKernel=false) {
    let r;
    if (n.kind==='literal' && typeof n.value==='number') r = [n.value,n.value];
    else if (n.kind==='var') r = env.get(n.name);
    else if (n.kind==='block' && !n.lets.length) return interval(n.result,env,checkedKernel);
    else if (n.kind==='unary' && n.op==='-') {
      const a = interval(n.arg,env,checkedKernel);
      if (a) r = [-a[1],-a[0]];
    } else if (n.kind==='binary' && ['+','-','*'].includes(n.op)) {
      const a = interval(n.left,env,checkedKernel), b = interval(n.right,env,checkedKernel);
      if (a && b) {
        const points = a.flatMap(x=>b.map(y=>n.op==='+'?x+y:n.op==='-'?x-y:x*y));
        r = [Math.min(...points),Math.max(...points)];
      }
    }
    if (r && !r.every(Number.isSafeInteger)) r = null;
    if (checkedKernel && !subset(r,[-2147483647,2147483647]))
      fail('KERNEL',n.pos,'Kernel needs bounded, signed 32-bit +, - or * expressions. INT_MIN is reserved.');
    return r;
  }
  // The incumbent interval recursion remains a separate oracle and preserves
  // the original first-error location for invalid kernels. Accepted guest
  // interval rows are the values consumed by refinement/subset checks.
  function refinementQuery(n,env,checkedKernel,bootstrap,receipt) {
    const expected=interval(n,env,checkedKernel);
    const fallback=reason=>{receipt.fallback[reason]=(receipt.fallback[reason]||0)+1;return expected;};
    if(bootstrap)return fallback('private-bootstrap');
    if(!selfHostedRefinement)return fallback('browser-host-fallback');
    const plan=selfHostedRefinement.plan(n,env);
    if(!plan.eligible)return fallback(plan.reason);
    try {
      const source=selfHostedRefinement.source();
      if(!refinementPassState||refinementPassState.sha256!==source.sha256){
        const compiled=compile(source.text,{[effectBootstrap]:true});
        for(const d of compiled.program)walk(d,x=>{if(x.operation)throw Error('Self-hosted refinement pass must have no host effects.');});
        if(Object.values(compiled.effects).some(row=>row.length))throw Error('Self-hosted refinement pass must be pure.');
        refinementPassState={sha256:source.sha256,compiled,cache:new Map()};
      }
      const {cache,compiled:{functions,program:passProgram}}=refinementPassState,
        key=JSON.stringify(plan.inputs);
      let result=cache.get(key);
      if(!result){
        const report={status:'error',checks:[],gates:[],output:[],steps:0};
        new Runtime(functions,report,{}).run(passProgram,plan.inputs,'run',false);
        if(report.status!=='ok'||report.output.length!==1||report.checks.length!==1||!report.checks[0].passed)
          throw Error('IRON refinement pass did not complete.');
        result={value:report.output[0],steps:report.steps};
      }
      const decoded=selfHostedRefinement.decode(result.value);
      if(decoded.fallback)return fallback(decoded.fallback);
      const prior=expected??null;
      if(JSON.stringify(decoded.range)!==JSON.stringify(prior))throw Error('IRON interval disagrees with independent host inference.');
      if(!cache.has(key)){
        if(cache.size>=128)cache.delete(cache.keys().next().value);
        cache.set(key,result);
      }
      receipt.engine='IRON';receipt.source='std/refinement-pass.iron';receipt.sourceSha256=source.sha256;
      receipt.validatedAgainst='host-interval-inference';receipt.committed=true;receipt.queries++;
      receipt.nodes+=plan.nodes;receipt.steps+=result.steps;
      return decoded.range;
    }catch(err){fail('REFINEMENT_PASS',n.pos,'Self-hosted refinement pass withheld: '+err.message);}
  }
  function boundFix(n,bounds) {
    if (n.kind!=='literal' || n.pos.kind!=='int') return;
    const value = Math.min(bounds[1],Math.max(bounds[0],n.value));
    if (value===n.value) return;
    return {kind:'clamp-literal',node:'literal',start:n.pos.offset,end:n.pos.offset+n.pos.value.length,text:String(value)};
  }
  // Retained trusted host reference, also the fallback for graphs outside
  // the guest pass's validated resource envelope.
  function propagateHostEffects(rows,reverse,queue) {
    for(let i=0;i<queue.length;i++){
      const d=queue[i];
      for(const user of reverse.get(d)||[]){
        const target=rows.get(user), len=target.size;
        for(const e of rows.get(d))target.add(e);
        if(len!==target.size)queue.push(user);
      }
    }
    return rows;
  }
  function closeEffects(program,direct,reverse,queue,bootstrap) {
    const fallback=(reason,size={})=>({rows:propagateHostEffects(direct,reverse,queue),
      effectPass:{engine:'host',pass:'transitive-effects',reason,...size}});
    if(bootstrap)return fallback('private-bootstrap');
    if(!selfHostedEffects)return fallback('browser-host-fallback');
    const plan=selfHostedEffects.plan(program,direct,reverse);
    const {nodes,statements,capabilities,edges}=plan,size={nodes,statements,capabilities,edges};
    if(!plan.eligible){
      if(plan.reason==='graph-outside-verified-bound'&&sparseEffects){
        const sparse=sparseEffects.plan(program,direct,reverse);
        if(!sparse.eligible)return fallback(sparse.reason,{...size,limits:{nodes:sparseEffects.MAX_NODES,edges:sparseEffects.MAX_EDGES,capabilities:sparseEffects.MAX_CAPS}});
        try {
          const expected=propagateHostEffects(new Map([...direct].map(([d,row])=>[d,new Set(row)])),reverse,queue.slice());
          const result=sparseEffects.run(sparse),computed=sparseEffects.decode(program,sparse,result);
          if(!selfHostedEffects.equal(program,computed,expected))throw Error('IRON sparse effect closure disagreed with independent host fixed point.');
          return {rows:computed,effectPass:{engine:'IRON-WASM',pass:'transitive-effects-sparse',source:'std/effects-sparse.iron',
            sourceSha256:result.sourceSha256,guestSha256:result.guestSha256,compilerSha256:result.compilerSha256,
            validatedAgainst:'host-fixed-point',processed:result.processed,...size}};
        }catch(err){fail('EFFECT_PASS',program[0]?.pos,'Self-hosted sparse effect pass withheld: '+err.message);}
      }
      return fallback(plan.reason,{...size,...(plan.limits?{limits:plan.limits}:{})});
    }
    // Independent host fixed point is an acceptance gate, not the committed
    // effect rows. Only the decoded IRON pass result flows to checker rules.
    const expected=propagateHostEffects(new Map([...direct].map(([d,row])=>[d,new Set(row)])),reverse,queue.slice());
    let result,steps,cached=false,sourceHash;
    try {
      const source=selfHostedEffects.source();sourceHash=source.sha256;
      if(!effectPassState||effectPassState.sha256!==sourceHash){
        const compiled=compile(source.text,{[effectBootstrap]:true});
        for(const d of compiled.program)walk(d,n=>{
          if(n.operation)throw Error('Self-hosted effect pass must have no host effects.');
        });
        if(Object.values(compiled.effects).some(row=>row.length))throw Error('Self-hosted effect pass must be pure.');
        effectPassState={sha256:sourceHash,compiled,cache:new Map()};
      }
      const cache=effectPassState.cache,key=JSON.stringify(plan.inputs),prior=cache.get(key);
      if(prior){result=prior.result;steps=prior.steps;cached=true;}
      else {
        const report={status:'error',checks:[],gates:[],output:[],steps:0};
        const {functions,program:passProgram}=effectPassState.compiled;
        const runtime=new Runtime(functions,report,{});
        runtime.run(passProgram,plan.inputs,'run',false);
        if(report.status!=='ok'||report.output.length!==1||report.checks.length!==1||!report.checks[0].passed)
          throw Error('IRON graph pass did not complete and verify dimensions.');
        result=report.output[0];steps=report.steps;
      }
      const computed=selfHostedEffects.decode(program,plan,result);
      if(!selfHostedEffects.equal(program,computed,expected))
        throw Error('IRON effect closure disagreed with independent host fixed point.');
      if(!cached){
        if(cache.size>=64)cache.delete(cache.keys().next().value);
        cache.set(key,{result:Object.freeze(result.slice()),steps});
      }
      return {rows:computed,effectPass:{engine:'IRON',pass:'transitive-effects',source:'std/effects.iron',
        sourceSha256:sourceHash,validatedAgainst:'host-fixed-point',cached,steps,...size}};
    } catch(err) {
      fail('EFFECT_PASS',program[0]?.pos,'Self-hosted effect pass withheld: '+err.message);
    }
  }
  // Type pass is hosted only by the existing pure interpreter during bootstrap.
  // The independently decoded IRON judgments replace eligible typed AST nodes;
  // no mismatch can proceed to effect/refinement/contracts or execution.
  function closeTypes(program,bootstrap,checker) {
    if(bootstrap)return {engine:'host',pass:'operator-types',reason:'private-bootstrap'};
    if(!selfHostedTypes)return {engine:'host',pass:'operator-types',reason:'browser-host-fallback'};
    try {
      const plan=selfHostedTypes.plan(program,n=>{
        const imp=checker.imports.get(n.name),f=checker.functions.get(n.name);
        if(imp?.effect==='Compute.Gpu')return null;
        return f?[...f.args.map(a=>a.type),f.type]:(imp?.sig||builtins.get(n.name));
      });
      const size={tapes:plan.tapes.length,typedNodes:plan.typedNodes,boundaryLeaves:plan.boundaryLeaves,signatureCalls:plan.signatureCalls,fallback:plan.fallback};
      if(!plan.tapes.length)return {engine:'host',pass:'operator-types',reason:'no-eligible-operator-tape',...size};
      const source=selfHostedTypes.source();
      if(!typePassState||typePassState.sha256!==source.sha256){
        const compiled=compile(source.text,{[effectBootstrap]:true});
        for(const d of compiled.program)walk(d,n=>{if(n.operation)throw Error('Self-hosted type pass must have no host effects.');});
        if(Object.values(compiled.effects).some(row=>row.length))throw Error('Self-hosted type pass must be pure.');
        typePassState={sha256:source.sha256,compiled,cache:new Map()};
      }
      const {cache,compiled:{functions,program:passProgram}}=typePassState;
      const pending=[];let steps=0;
      for(const tape of plan.tapes){
        const key=JSON.stringify(tape.inputs);let result=cache.get(key);
        if(!result){
          const report={status:'error',checks:[],gates:[],output:[],steps:0};
          const runtime=new Runtime(functions,report,{});
          runtime.run(passProgram,tape.inputs,'run',false);
          if(report.status!=='ok'||report.output.length!==1||report.checks.length!==2||report.checks.some(c=>!c.passed))
            throw Error('IRON type pass did not complete and verify tape.');
          result={types:Object.freeze(report.output[0].slice()),steps:report.steps};
          selfHostedTypes.verify(tape,result.types);
          if(cache.size>=128)cache.delete(cache.keys().next().value);
          cache.set(key,result);
        }
        const decoded=selfHostedTypes.verify(tape,result.types);
        pending.push([tape,decoded]);steps+=result.steps;
      }
      for(const [tape,types] of pending)selfHostedTypes.commit(tape,types);
      return {engine:'IRON',pass:'operator-types',source:'std/type-pass.iron',sourceSha256:source.sha256,
        validatedAgainst:'host-type-checker',committed:true,steps,...size};
    }catch(err){fail('TYPE_PASS',program[0]?.pos,'Self-hosted type pass withheld: '+err.message);}
  }
  function analyze(program,functions,imports,force,bootstrap,externalNames=new Set()) {
    if (program.slice(1).some(d=>d.kind==='mode') ||
        (program[0].kind==='mode' && !['strict','script'].includes(program[0].name)))
      fail('MODE',program.find(d=>d.kind==='mode')?.pos,'Start with mode script or mode strict.');
    const strictTypes = !!force || (program[0].kind==='mode' && program[0].name==='strict');
    const rows = new Map(), reverse = new Map(), queue = [];
    const facts = new Map();
    const refinementPass={engine:'host',pass:'closed-integer-intervals',queries:0,nodes:0,steps:0,fallback:Object.create(null)};
    const query=(expr,env,kernel=false)=>refinementQuery(expr,env,kernel,bootstrap,refinementPass);
    for (const d of program) {
      const direct = new Set();
      rows.set(d,direct);
      let ranges = definition(d) ? new Map(d.args.map(a=>[a.name,a.bounds])) : facts;
      // A later re-binding inside a block must not inherit a moved name's interval.
      if (strictTypes) walk(d,n=>{
        if (n.kind==='let' && n.moved && n !== d && ranges.has(n.moved.value)) {
          if (ranges===facts) ranges=new Map(facts);
          ranges.delete(n.moved.value);
        }
      });
      if (d.kind === 'kernel') {
        if (d.args.length !== 1 || !subset(d.args[0].bounds,[-2147483647,2147483647]) || d.type !== 'Int')
          fail('KERNEL',d.pos,'A kernel takes one Int[lo..hi] and returns Int.');
        d.outputRange = query(d.body,ranges,true);
        if (d.bounds && !subset(d.outputRange,d.bounds)) fail('REFINEMENT',d.pos,'Kernel result exceeds its contract.');
      }
      if (strictTypes && d.bounds) {
        const expr = d.kind==='input' ? d.expr : d.body;
        if (expr && !subset(query(expr,ranges),d.bounds))
          fail('REFINEMENT',d.pos,'Result range is not statically established.',boundFix(expr,d.bounds));
      }
      walk(d,n=>{
        if (n.kind !== 'call') return;
        const imported = imports.get(n.name);
        if (imported) {
          n.operation = imported.path; direct.add(imported.effect);
          return;
        }
        const f = functions.get(n.name);
        if (!f) return;

        if (externalNames.has(n.name)) { for(const e of f.effects) direct.add(e); } else {
          if (!reverse.has(f)) reverse.set(f,new Set());
          reverse.get(f).add(d);
        }
        if (strictTypes) f.args.forEach((arg,i)=>{
          if (arg.bounds && !subset(query(n.args[i],ranges),arg.bounds))
            fail('REFINEMENT',n.pos,'Cannot prove '+arg.name+' in '+arg.bounds.join('..')+'.',boundFix(n.args[i],arg.bounds));
        });
      });
      if (d.kind==='input') facts.set(d.name,d.bounds);
      if (d.kind==='let') {
        const r = strictTypes?query(d.expr,facts):interval(d.expr,facts);
        if (d.moved) facts.delete(d.moved.value);
        facts.set(d.name,r);
      }
      if (direct.size) queue.push(d);
    }
    const closed=closeEffects(program,rows,reverse,queue,bootstrap);
    const effects = Object.create(null);
    for (const d of program) {
      const row = [...closed.rows.get(d)].sort();
      if (definition(d)) effects[d.name] = row;
      if (row.length && d.kind !== 'fn' && d.kind !== 'emit')
        fail('EFFECT',d.pos,'Only functions and emit may perform effects. '+d.kind+' uses '+row.join(', ')+'.');
      if (d.kind !== 'fn' && d.kind !== 'kernel') continue;
      const declared = d.needs && [...d.needs].sort();
      if ((d.exported && !declared) || (declared && JSON.stringify(declared)!==JSON.stringify(row))) {
        const replacement = 'needs { '+row.join(', ')+' } ';
        const fix = {kind:'replace-contract',node:d.name,start:d.contract.offset,end:d.endContract,text:replacement};
        fail('EFFECT',d.contract,'Contract for '+d.name+' must be '+replacement.trim()+'.',fix);
      }
    }
    return {effects,strictTypes,rows:closed.rows,effectPass:closed.effectPass,refinementPass};
  }
  function simulation() {
    return {"Clock.now":()=>1700000000000,"Random.draw":([n])=>17%n,"Compute.Gpu.map":(_,cpu)=>cpu(),"std.gpu.map":(_,cpu)=>cpu()};
  }
  // Reuse unchanged syntax only within a private session. A replacement must
  // preserve source length, line boundaries, outer braces and definition count.
  const incremental=Symbol('incremental');
  function reparse(source,previous) {
    const old=previous?.source,program=previous?.program;
    if (!program || typeof source!=='string'||source.length!==old.length) return parse(source);
    if (source===old) return program;
    let lo=0,hi=source.length;
    while(old[lo]===source[lo])lo++;
    while(hi>lo && old[hi-1]===source[hi-1])hi--;
    if (/^[^\r\n]*$/.test(old.slice(lo,hi)) && /^[^\r\n]*$/.test(source.slice(lo,hi))) {
      const at=program.findIndex(d=>d.kind==='fn'&&d.body.pos.offset<lo&&d.span[1]>hi);
      if (at>=0) {
        const [start,end]=program[at].span;
        const line=program[at].pos.line;
        const col=start-old.lastIndexOf('\n',start-1);
        // Include the original coordinates in every token and diagnostic.
        const part=source.slice(start,end);
        try {
          const tokens=lex(part);
          for(const t of tokens) {
            if (t.line===1)t.column+=col-1;
            t.line+=line-1;
            t.offset+=start;
          }
          const fresh=new Parser(tokens).program();
          if(fresh.length===1 && fresh[0].kind==='fn' && fresh[0].span[1]===end) {
            const next=program.slice();next[at]=fresh[0];
            if(next.reduce((n,d)=>n+d.tokenCount,0)<=limits.tokens)return next;
          }
        } catch(error) { if(!(error instanceof IronError || error instanceof RangeError))throw error; }
      }
    }
    return parse(source);
  }
  function session() {
    const cache = new Map(), previous={};
    return {execute(source,options={}) {
      if (cache.size > 2000) cache.clear();
      return execute(source,{...options,cache,[incremental]:previous});
    }, clear(){cache.clear();previous.source=previous.program=null;}};
  }
  function patch(source,fix,options={}) {
    // Accept only the exact edit independently derived from the current parse.
    const result = execute(source,{...options,mode:'check'});
    if (!fix || !result.error?.fix || JSON.stringify(fix)!==JSON.stringify(result.error.fix))
      fail('PATCH',null,'Stale or unrecognized edit.');
    const next = source.slice(0,fix.start)+fix.text+source.slice(fix.end);
    const checked = execute(next,{...options,mode:'check'});
    if (checked.status !== 'checked') fail('PATCH',null,'Patch did not pass a fresh check.');
    return next;
  }

  function compile(source,{cache,strictTypes=false,[incremental]:previous,ceilings,[effectBootstrap]:bootstrap=false}={}) {
    // Eligible small sessions still commit the complete guest token array; the
    // checker retains its independent per-definition cache. For larger files
    // keep the existing host incremental reparse (without a second full lex).
    const eligible=selfHostedLexer&&!bootstrap&&typeof source==='string'&&source.length<=selfHostedLexer.MAX_UNITS;
    const lexical=!previous?.program||eligible?closeLex(source,bootstrap):null;
    const program = lexical?new Parser(lexical.tokens).program():reparse(source,previous);
    const parserPass=closeParser(program,lexical,bootstrap);
    const lexPass=lexical?.lexPass||{engine:'host',pass:'lexical-tokenization',reason:bootstrap?'private-bootstrap':!selfHostedLexer?'browser-host-fallback':'warm-incremental-reparse'};
    const stats = {checked:0,reused:0};
    const checker = new Checker([],!bootstrap);
    const functions = checker.check(program,cache,source,stats);
    const typePass = closeTypes(program,bootstrap,checker);
    const analysis = analyze(program,functions,checker.imports,strictTypes,bootstrap);
    const guarantees=contracts.check({program,functions,limits,fail,Runtime,walk,checkBound,ceilings,...analysis});
    if(previous){previous.program=program;previous.source=source;}
    return {program,functions,stats,effects:analysis.effects,statementEffects:program.map(d=>[...analysis.rows.get(d)].sort()),strictTypes:analysis.strictTypes,guarantees,lexPass,parserPass,typePass,resolverPass:checker.resolverStats,ownershipPass:checker.ownershipStats,globalPass:checker.globalStats,effectPass:analysis.effectPass,refinementPass:analysis.refinementPass};
  }

  // Editor-only Tier 1 frontend. Explicitly cannot enter Runtime or the proof,
  // linker, optimizer, contract-budget or sandbox pipeline. External rows are
  // checked interface summaries supplied only by the workspace frontend.
  function frontend(source,{parsed=null,external=[],strictTypes=false}={}) {
    const report={version,tier:'frontend-only',status:'error',executionAuthorized:false,
      proofs:'deferred',generatedArtifacts:0,checks:[],effects:Object.create(null),exports:[]};
    try {
      if(typeof source!=='string')fail('SOURCE',null,'Expected IRON source text.');
      const program=parsed===null?parse(source):parsed;
      if(!Array.isArray(program)||!program.length)fail('SOURCE',null,'Expected a nonempty parsed IRON module.');
      const seen=new Set();
      const typeOK=t=>typeof t==='string'&&/^\[{0,8}(?:Int|Bool|Text|Decision|Py)\]{0,8}$/.test(t)&&
        (t.match(/\[/g)||[]).length===(t.match(/\]/g)||[]).length;
      const rangeOK=r=>r===null||r===undefined||(Array.isArray(r)&&r.length===2&&r.every(Number.isSafeInteger)&&r[0]<=r[1]);
      for(const d of external){
        if(!d||d.kind!=='fn'||typeof d.name!=='string'||!/^[_A-Za-z]\w*$/.test(d.name)||seen.has(d.name)||
           builtins.has(d.name)||keywords.has(d.name)||!typeOK(d.type)||!rangeOK(d.bounds)||
           !Array.isArray(d.args)||d.args.some(a=>!a||!typeOK(a.type)||!rangeOK(a.bounds))||
           !Array.isArray(d.effects)||d.effects.some(e=>typeof e!=='string'||!/^[A-Za-z][A-Za-z0-9_.]*$/.test(e)))
          fail('IMPORT',null,'Invalid or conflicting external interface.');
        seen.add(d.name);
      }
      const stats={checked:0,reused:0};
      const checker=new Checker(external),functions=checker.check(program,null,source,stats);
      const analysis=analyze(program,functions,checker.imports,strictTypes,true,seen);
      report.effects=analysis.effects;report.strictTypes=analysis.strictTypes;report.stats=stats;
      report.usedEffects=[...new Set([...checker.imports.values()].map(d=>d.effect).concat([...analysis.rows.values()].flatMap(row=>[...row])))].sort();
      report.effectsEngine='host-static-fixed-point';
      report.exports=program.filter(d=>d.kind==='fn'&&d.exported).map(d=>({name:d.name,kind:'fn',type:d.type,
        bounds:d.bounds??null,args:d.args.map(a=>({name:a.name,type:a.type,bounds:a.bounds??null})),effects:analysis.effects[d.name]||[]}));
      report.deferred=program.filter(d=>d.budgets||d.ensures?.length).map(d=>({name:d.name,line:d.pos.line,budgets:d.budgets||null,ensures:d.ensures?.length||0}));
      report.status='checked';
    }catch(e){
      if(e instanceof IronError)report.error=e.info;
      else if(e instanceof RangeError)report.error={code:'LIMIT',line:1,column:1,message:'Program is too deeply nested.'};
      else throw e;
    }
    return report;
  }

  class Runtime {
    constructor(functions,report,options) {
      this.handlers = options.handlers || {};
      this.replay = options.replay;
      this.cursor = 0;
      this.trace = options.trace ? [] : null;
      this.traceBudget = limits.data;
      this.debug = options.debug;
      this.historyBudget = limits.data;
      if (this.debug) report.frames = [];
      this.stack = [];
      this.callers = [];
      this.fault = false;
      this.functions = functions;
      this.report = report;
      this.sizes = new WeakMap();
      this.remaining = options[parserCompilerData]===true?selfHostedParser.MAX_COMPILER_DATA:limits.data;
      this.outputLeft = limits.output;
      this.depth = 0;
      this.cases = 0;
    }
    tick(pos,n=1) {
      this.report.steps += n;
      if (this.report.steps > limits.steps) fail('LIMIT',pos,'Step limit exceeded.');
    }
    size(value) {
      if (typeof value === 'string') return 2 + value.length;
      if (typeof value === 'object') return this.sizes.get(value);
      return 16;
    }
    // Count expanded size, even for repeated references, before serialization.
    charge(value,pos) {
      if (typeof value === 'number') {
        if (!Number.isSafeInteger(value)) fail('RANGE',pos,'Integer overflow.');
        return value === 0 ? 0 : value;
      }
      if (typeof value === 'string' && value.length > limits.text) fail('LIMIT',pos,'Text too long.');
      if (typeof value === 'object' && !this.sizes.has(value)) {
        let n = 2;
        if (Array.isArray(value)) {
          if (value.length > limits.list) fail('LIMIT',pos,'List too long.');
          for (const item of value) n += this.size(item)+1;
        } else if (value.pyRef) n=48;
        else n = 60 + this.size(value.gate) + this.size(value.reasons);
        this.sizes.set(value,n);
      }
      this.remaining -= this.size(value);
      if (this.remaining < 0) fail('LIMIT',pos,'Value budget exceeded.');
      return value;
    }
    input(value,type,pos,name) {
      this.tick(pos);
      if (type==='Py') {
        if (!Number.isSafeInteger(value?.pyRef) || value.pyRef<1) fail('HANDLER',pos,'Expected a Python object handle.');
        return this.charge(Object.freeze({pyRef:value.pyRef}),pos);
      }
      if (isList(type) && Array.isArray(value)) {
        if (value.length > limits.list) fail('LIMIT',pos,'Input list too long.');
        return this.charge(value.map((v,i)=>this.input(v,itemOf(type),pos,name+'['+i+']')),pos);
      }
      if (primitive(value) !== type || (type === 'Int' && !Number.isSafeInteger(value))) {
        fail('INPUT',pos,'Input '+name+' must be '+type+'.');
      }
      return this.charge(value,pos);
    }
    builtin(name,args,pos) {
      const [a,b] = args;
      switch (name) {
        case 'number':
          if(!/^-?(0|[1-9][0-9]*)$/.test(a.trim())||!Number.isSafeInteger(Number(a)))fail('NUMBER',pos,'Expected a safe decimal integer.');
          return Number(a);
        case 'trimEnd': return this.charge(a.trimEnd(),pos);
        case 'width': return a.length;
        case 'starts': return a.startsWith(b);
        case 'len': return a.length;
        case 'unique': return Array.from(new Set(a));
        case 'sum': return a.reduce((acc,n)=>this.charge(acc+n,pos),0);
        case 'all': return a.every(Boolean);
        case 'any': return a.some(Boolean);
        case 'at':
          if (b<0 || b>=a.length) fail('INDEX',pos,'List index '+b+' is out of bounds.');
          return a[b];
        case 'range':
          if (b-a > limits.list) fail('LIMIT',pos,'Range too large.');
          return Array.from({length:Math.max(0,b-a)},(_,i)=>a+i);
        case 'join':
          if (a.length>1 && b.length*(a.length-1)>limits.text) fail('LIMIT',pos,'Joined text too long.');
          return a.join(b);
        case 'min': return Math.min(a,b);
        case 'max': return Math.max(a,b);
        case 'abs': return Math.abs(a);
        case 'str': return String(a);
        case 'allowed': return a.allowed;
        case 'reasons': return a.reasons;
        default: fail('INTERNAL',pos,'Unknown builtin.');
      }
    }
    frame(kind,pos,env,extra={}) {
      if (!this.debug || this.report.truncated) return;
      const frame = {kind,line:pos.line,column:pos.column,stack:this.stack.slice(),
        locals:Object.fromEntries(env),...extra};
      this.historyBudget-=JSON.stringify(frame).length;
      if (this.historyBudget<0 || this.report.frames.length>=2048) {
        this.report.truncated=true;
        return;
      }
      this.report.frames.push(frame);
    }
    record(request,response,env,pos) {
      if (this.trace) {
        const event={request,...response,locals:Object.fromEntries(env)};
        this.traceBudget-=JSON.stringify(event).length;
        if (this.traceBudget<0) fail('LIMIT',pos,'Trace exceeds the effect budget.');
        this.trace.push(event);
      }
      this.frame(request.operation,pos,env,{request,...response});
    }
    effect(n,env) {
      const op = n.operation, spec = operations.get(op), gpu = spec.effect === 'Compute.Gpu';
      const args = n.args.map((a,i)=>gpu && !i?a.name:this.evaluate(a,env));
      const kernel = gpu ? this.functions.get(args[0]) : null;
      if (gpu) for (const x of args[1]) checkBound(x,kernel.args[0].bounds,n.pos);
      if (op === 'Random.draw' && args[0]<=0) fail('RANGE',n.pos,'draw needs a positive upper bound.');
      const expected = gpu ? args[1].map(x=>this.evaluate(kernel.body,new Map([[kernel.args[0].name,x]]))) : null;
      const request = {operation:op,line:n.pos.line,column:n.pos.column,args};
      let value;
      try {
      if (this.replay) {
        const event = this.replay[this.cursor++];
        if (!event || JSON.stringify(event.request)!==JSON.stringify(request))
          fail('REPLAY',n.pos,'Trace diverged at event '+this.cursor+'.');
        if (event.failure) {
          if (!['HANDLER','INPUT','RANGE','LIMIT'].includes(event.failure.code) || typeof event.failure.message!=='string')
            fail('REPLAY',n.pos,'Invalid recorded failure.');
          fail(event.failure.code,n.pos,event.failure.message);
        }
        value = event.value;
      } else {
        const handler = Object.hasOwn(this.handlers,op) && this.handlers[op];
        if (typeof handler !== 'function') fail('HANDLER',n.pos,'No handler provided for '+op+'.');
        const reference = gpu ? ()=>expected.slice() : undefined;
        try { value = handler(JSON.parse(JSON.stringify(args)),reference,kernel); }
        catch (e) {
          if (e instanceof IronError) throw e;
          fail('HANDLER',n.pos,op+' failed: '+e.message);
        }
      }
      value = this.input(value,spec.sig.at(-1),n.pos,op);
      if (gpu && (value.length !== args[1].length || value.some(x=>!subset([x,x],kernel.outputRange))))
        fail('HANDLER',n.pos,'Invalid kernel result shape or range.');
      if(gpu && expected.some((x,i)=>value[i]!==x))fail('HANDLER',n.pos,'Incorrect compute result.');
      if (op==='Random.draw' && (value<0 || value>=args[0])) fail('HANDLER',n.pos,'draw result outside [0, upper).');
      } catch (err) {
        if (err instanceof IronError && err.info.code!=='REPLAY')
          this.record(request,{failure:err.info},env,n.pos);
        throw err;
      }
      this.record(request,{value},env,n.pos);
      return value;
    }

    call(node,env) {
      if (node.operation) return this.effect(node,env);
      const args = node.args.map(a=>this.evaluate(a,env)), f = this.functions.get(node.name);
      if (!f) return this.charge(this.builtin(node.name,args,node.pos),node.pos);
      if (++this.depth > limits.depth) fail('LIMIT',node.pos,'Call depth exceeded.');
      if (this.debug) {
        this.callers.push({name:this.stack.at(-1)||'main',line:node.pos.line,column:node.pos.column,env});
        this.stack.push(f.name);
      }
      try {
        const local = new Map(f.args.map((a,i)=>[a.name,args[i]]));
        if (this.debug) this.frame('enter '+f.name,node.pos,local);
        f.args.forEach((a,i)=>checkBound(args[i],a.bounds,node.pos));
        if (f.body) return checkBound(this.evaluate(f.body,local),f.bounds,node.pos);
        const reasons = [];
        for (const r of f.rules) if (!this.evaluate(r.cond,local)) {
          const why = this.evaluate(r.reason,local);
          reasons.push(why.trim()?why:'Rule failed at line '+r.pos.line);
        }
        this.charge(reasons,node.pos);
        return this.charge({gate:f.name,allowed:!reasons.length,reasons},node.pos);
      } finally { if (this.debug) {this.stack.pop();this.callers.pop();} --this.depth; }
    }
    binary(n,env) {
      const a = this.evaluate(n.left,env);
      if (n.op === 'and') return a && this.evaluate(n.right,env);
      if (n.op === 'or') return a || this.evaluate(n.right,env);
      const b = this.evaluate(n.right,env);
      switch (n.op) {
        case '==': return a === b;
        case '!=': return a !== b;
        case 'in': return b.includes(a);
        case '<': return a < b;
        case '>': return a > b;
        case '<=': return a <= b;
        case '>=': return a >= b;
        case '+': return Array.isArray(a) ? a.concat(b) : a+b;
        case '-': return a-b;
        case '*': return a*b;
        case '/': case '%':
          if (b === 0) fail('ZERO',n.pos,'Division by zero.');
          return n.op === '/' ? Math.trunc(a/b) : a%b;
        default: fail('INTERNAL',n.pos,'Unknown operator.');
      }
    }
    evaluate(n,env) {
      if (!this.debug) return this.step(n,env);
      try { return this.step(n,env); }
      catch(e) {
        if (!this.fault) {
          this.fault = true;
          const point={line:n.pos.line,column:n.pos.column,stack:this.stack.slice(),locals:Object.fromEntries(env),callers:[]};
          let left=limits.data;
          for(let i=this.callers.length-1;i>=0;i--){
            const {name,line,column,env:scope}=this.callers[i];
            const frame={name,line,column,locals:Object.fromEntries(scope)};
            left-=JSON.stringify(frame).length;
            if(left<0){point.callersTruncated=true;break;}
            point.callers.unshift(frame);
          }
          this.report.failurePoint=point;
          this.frame('fault',n.pos,env,{failure:e.info||{message:e.message}});
        }
        throw e;
      }
    }
    step(n,env) {
      this.tick(n.pos);
      switch (n.kind) {
        case 'literal': return n.value;
        case 'var': return env.get(n.name);
        case 'edit': {
          const owned = env.get(n.original.value).slice();
          for (const w of n.writes) {
            const i = this.evaluate(w.index,env);
            if (i < 0 || i >= owned.length) fail('INDEX',w.pos,'Write outside the edit buffer.');
            owned[i] = this.evaluate(w.expr,env);
            if (this.debug) this.frame('set '+n.loan.value,w.pos,env,{index:i,workspace:owned.slice()});
          }
          return this.charge(owned,n.pos);
        }
        case 'if': return this.evaluate(this.evaluate(n.cond,env)?n.yes:n.no,env);
        case 'list': return this.charge(n.items.map(item=>this.evaluate(item,env)),n.pos);
        case 'unary': {
          const arg = this.evaluate(n.arg,env);
          return n.op === 'not' ? !arg : this.charge(-arg,n.pos);
        }
        case 'binary': return this.charge(this.binary(n,env),n.pos);
        case 'call': return this.call(n,env);
        case 'map': {
          const values = this.evaluate(n.from,env), local = new Map(env), result = [];
          for (const v of values) {
            local.set(n.item.value,v);
            if (!n.cond || this.evaluate(n.cond,local)) result.push(this.evaluate(n.body,local));
          }
          return this.charge(result,n.pos);
        }
        case 'block': {
          if (!n.lets.length) return this.evaluate(n.result,env);
          const local = new Map(env);
          for (const d of n.lets) {
            const v = this.evaluate(d.expr,local);
            if (d.moved) local.delete(d.moved.value);
            local.set(d.name,v);
            if (this.debug) this.frame('let '+d.name,d.pos,local);
          }
          return this.evaluate(n.result,local);
        }
        default: fail('INTERNAL',n.pos,'Unknown expression.');
      }
    }
    verify(d,env) {
      const domains = d.domains.map(a=>this.evaluate(a.expr,env));
      let total = 1;
      for (const domain of domains) {
        if (!domain.length) fail('EMPTY',d.pos,'Empty verification domain. Supply at least one case.');
        total *= domain.length;
      }
      if (total + this.cases > limits.cases) fail('LIMIT',d.pos,'More than 10,000 verification cases.');
      this.cases += total;
      const local = new Map(env);
      const row = {name:d.label,line:d.pos.line,passed:false,cases:0,total};
      this.report.checks.push(row);
      for (let i=0; i<total; i++) {
        let index = i;
        for (let j=domains.length-1; j>=0; j--) {
          const domain = domains[j];
          local.set(d.domains[j].name,domain[index%domain.length]);
          index = Math.floor(index/domain.length);
        }
        row.cases++;
        try {
          if (this.evaluate(d.body,local)) continue;
        } catch (error) {
          row.witness = Object.fromEntries(d.domains.map(a=>[a.name,local.get(a.name)]));
          throw error;
        }
        row.witness = Object.fromEntries(d.domains.map(a=>[a.name,local.get(a.name)]));
        return false;
      }
      row.passed = true;
      return true;
    }
    run(program,inputs,mode,strict) {
      const env = new Map(), guards = [], emissions = [], report = this.report;
      const expected = new Set(program.filter(d=>d.kind==='input').map(d=>d.name));
      if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) fail('INPUT',null,'Inputs must be a JSON object.');
      for (const k of Object.keys(inputs)) if (!expected.has(k)) fail('INPUT',null,'Unknown input '+k+'.');
      if (strict && (!program.some(d=>d.kind==='verify') || !program.some(d=>d.kind==='guard'))) {
        fail('STRICT',null,'Strict mode requires both verify and guard.');
      }
      if (mode === 'check') { report.status = 'checked'; return; }
      if (mode === 'verify' && !program.some(d=>d.kind==='verify')) fail('EMPTY',null,'Add at least one verify block.');
      const defer = d=>{
        // Capture only referenced immutable bindings at the declaration site.
        const captured = new Map();
        walk(d.expr,n=>{
          if (n.kind==='var' && env.has(n.name)) captured.set(n.name,env.get(n.name));
          if (n.kind==='edit') captured.set(n.original.value,env.get(n.original.value));
        });
        return {...d,captured};
      };
      for (const d of program) {
        switch (d.kind) {
          case 'let': {
            const v = this.evaluate(d.expr,env);
            if (d.moved) env.delete(d.moved.value);
            env.set(d.name,v);
            if (this.debug) this.frame('let '+d.name,d.pos,env);
            break;
          }
          case 'input':
            if (Object.hasOwn(inputs,d.name)) env.set(d.name,this.input(inputs[d.name],d.type,d.pos,d.name));
            else if (d.expr) env.set(d.name,this.evaluate(d.expr,env));
            else fail('INPUT',d.pos,'Missing input '+d.name+' ('+d.type+').');
            checkBound(env.get(d.name),d.bounds,d.pos);
            if (this.debug) this.frame('input '+d.name,d.pos,env);
            break;
          case 'verify':
            if (!this.verify(d,env)) {
              this.frame('failed check',d.pos,env,{check:report.checks.at(-1)});
              report.status = 'failed'; return;
            }
            this.frame('verified',d.pos,env,{check:report.checks.at(-1)});
            break;
          case 'guard': guards.push(defer(d)); break;
          case 'emit': emissions.push(defer(d)); break;
        }
      }
      for (const g of guards) {
        const decision = this.evaluate(g.expr,g.captured);
        this.charge(decision,g.pos);
        report.gates.push({...decision,line:g.pos.line});
        this.frame('guard '+decision.gate,g.pos,g.captured,{decision});
      }
      if (report.gates.some(g=>!g.allowed)) { report.status = 'withheld'; return; }
      if (mode === 'verify') { report.status = 'verified'; return; }
      // A late failure must never leak an earlier emit.
      const pending = [];
      for (const e of emissions) {
        const value = this.evaluate(e.expr,e.captured);
        this.outputLeft -= JSON.stringify(value).length;
        if (this.outputLeft < 0) fail('LIMIT',e.pos,'Output too large.');
        pending.push(value);
        this.frame('emit',e.pos,e.captured,{value});
      }
      report.output = pending;
      report.status = 'ok';
    }
  }

  function execute(source,options={}) {
    const {inputs={},mode='run',strict=options.policy??false} = options;
    const report = {version,mode,status:'error',checks:[],gates:[],output:[],steps:0};
    try {
      if (!['check','verify','run'].includes(mode)) fail('MODE',null,'Use check, verify or run.');
      if (typeof source !== 'string') fail('SOURCE',null,'Expected source text.');
      const {program,functions,stats,effects,strictTypes,guarantees,effectPass,typePass,lexPass,parserPass,refinementPass} = compile(source,options);
      if(guarantees.length)report.guarantees=guarantees;
      Object.assign(report,{stats,effects,strictTypes,effectPass,typePass,lexPass,parserPass,refinementPass});
      if (options.inspect) options.inspect(program);
      const rt = new Runtime(functions,report,options);
      if (rt.trace) report.trace = rt.trace;
      try { rt.run(program,inputs,mode,strict); }
      catch (err) {
        if (rt.replay && rt.cursor!==rt.replay.length) fail('REPLAY',null,'Mismatched event count.');
        throw err;
      }
      if (rt.replay && rt.cursor !== rt.replay.length) {
        report.status='error'; report.output=[];
        fail('REPLAY',null,'Unused replay events.');
      }
    } catch (err) {
      if (err instanceof IronError) report.error = err.info;
      else if (err instanceof RangeError) report.error = {code:'LIMIT',line:1,column:1,message:'Program is too deeply nested.'};
      else throw err;
    }
    return report;
  }
  function snapshotResult(r) {
    return {status:r.status,checks:r.checks,gates:r.gates,output:r.output,error:r.error||null};
  }
  function replayCeilings(value,source) {
    if(!Array.isArray(value)||value.length>limits.tokens||value.some(a=>!a||typeof a!=='object'||Array.isArray(a)||
      Object.keys(a).sort().join(',')!=='allow,end,name,start'||
      typeof a.name!=='string'||!a.name.length||a.name.length>limits.text||
      !Number.isSafeInteger(a.start)||!Number.isSafeInteger(a.end)||a.start<0||a.end<a.start||
      !Array.isArray(a.allow)||a.allow.some(x=>typeof x!=='string'||!x.length||x.length>limits.text)))
      throw Error('Malformed trace permission context.');
    return value.map(a=>({name:a.name,start:a.start,end:a.end,allow:[...a.allow]}));
  }
  function capture(source,options={}) {
    const {inputs={},policy=false,strictTypes=false,debug=true,handlers={}}=options;
    const ceilings=options.ceilings===undefined?undefined:replayCeilings(options.ceilings,source);
    const report=execute(source,{inputs,policy,strictTypes,debug,handlers,trace:true,replay:options.replay,ceilings});
    // Frames are regenerated by replay, so the portable file contains no redundant local snapshots.
    const tape={format:'IRONTRACE/1',version,source,inputs,policy,strictTypes,
      events:(report.trace||[]).map(({locals,...e})=>e),result:snapshotResult(report)};
    if(ceilings!==undefined)tape.ceilings=ceilings;
    return {report,tape};
  }
  function replay(tape) {
    if(tape?.format==='IRON-NATIVE/1')tape=normalizeNative(tape);
    if (!tape || tape.format!=='IRONTRACE/1' || ![version,'0.11.2','0.11.1','0.11.0','0.10.0','0.9.0','0.8.0','0.7.0','0.6.0','0.5.0','0.4.0','0.3.0'].includes(tape.version) || typeof tape.source!=='string' ||
        tape.source.length>limits.source || !Array.isArray(tape.events) || !tape.result ||
        typeof tape.policy!=='boolean' || typeof tape.strictTypes!=='boolean')
      throw new Error('Unsupported or malformed IRON trace.');
    const {source,inputs,policy,strictTypes,events}=tape;
    const ceilings=Object.hasOwn(tape,'ceilings')?replayCeilings(tape.ceilings,source):undefined;
    const report=execute(source,{inputs,policy,strictTypes,replay:events,trace:true,debug:true,ceilings});
    if (report.error?.code==='REPLAY' || (report.trace||[]).length!==events.length ||
        JSON.stringify(snapshotResult(report))!==JSON.stringify(tape.result))
      throw new Error('Trace diverged. No output released.');
    return {...report,replayed:true};
  }
  function domain(source,name) {
    const {functions,effects}=compile(source),f=functions.get(name);
    if(!f?.body || effects[name].length || f.type!=='Int' || f.args.length>8 || f.args.some(a=>!a.bounds))
      throw Error('Expected pure bounded integer function.');
    const count=f.args.reduce((n,a)=>n*(a.bounds[1]-a.bounds[0]+1),1);
    if(count>16384)throw Error('Finite domain exceeds 16,384 cases.');
    const rt=new Runtime(functions,{steps:0},{}),rows=[];
    for(let i=0;i<count;i++){
      let q=i;
      const env=new Map();
      for(const a of f.args){
        const n=a.bounds[1]-a.bounds[0]+1;
        env.set(a.name,a.bounds[0]+q%n);q=Math.floor(q/n);
      }
      const args=Array.from(env.values());
      try{rows.push({args,value:checkBound(rt.evaluate(f.body,env),f.bounds,f.pos)});}
      catch(e){if(e.info?.code!=='ZERO')throw e;rows.push({args,error:'ZERO',line:e.info.line,column:e.info.column});}
    }
    return rows;
  }
  function normalizeNative(tape) {
    if(tape?.format!=='IRON-NATIVE/1'||tape.version!==nativeTraceVersion||typeof tape.source!=='string'||!Array.isArray(tape.args)||
       !tape.args.every(Number.isSafeInteger)||tape.args.length>8)throw Error('Malformed native trap.');
    const prog=parse(tape.source);
    if(prog.length!==1||prog[0].kind!=='fn'||prog[0].args.length!==tape.args.length)throw Error('Expected one bounded native function.');
    const source=tape.source+'\nemit '+prog[0].name+'('+tape.args.join(', ')+')\n';
    const run=capture(source);
    if(run.report.error?.code!=='ZERO'||run.report.failurePoint?.line!==tape.line||run.report.failurePoint?.column!==tape.column)throw Error('Native trap did not reproduce.');
    return run.tape;
  }
  function parse(source) { return new Parser(lex(source)).program(); }
  // Trusted static descriptors, copied for the independent semantic guest
  // pipeline. No parser, checker, runtime or host capability is invoked.
  function semanticRegistry(){return {keywords:[...keywords],services:[...operations].map(([path,row])=>[path,{effect:row.effect,sig:row.sig.slice()}])};}
  const api={version,nativeTraceVersion,execute,compile,frontend,parse,limits,session,patch,simulation,capture,replay,domain,normalizeNative,semanticRegistry};
  // Node-only immutable load identity; browser UMD exports remain unchanged.
  if(typeof loadedSourceSha256==='string')Object.defineProperty(api,'loadedSourceSha256',{value:loadedSourceSha256});
  return Object.freeze(api);
});
