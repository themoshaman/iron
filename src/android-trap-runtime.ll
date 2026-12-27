module asm ".text"
module asm ".global _start"
module asm ".type _start,%function"
module asm "_start:"
module asm "mov x0, sp"
module asm "bl iron_main"
module asm "mov x8, #93"
module asm "svc #0"
module asm "brk #0"

; Write actual bytes to stdout/stderr using AArch64 syscall 64.
; Partial writes and interrupted writes retry; other failures exit 74.
define internal void @write_all(i64 %fd, ptr %data, i64 %length) {
entry:
  br label %loop
loop:
  %p = phi ptr [ %data, %entry ], [ %p, %retry ], [ %pnext, %advance ]
  %n = phi i64 [ %length, %entry ], [ %n, %retry ], [ %nnext, %advance ]
  %done = icmp eq i64 %n, 0
  br i1 %done, label %ret, label %write
write:
  %r = call i64 asm sideeffect "svc #0", "={x0},{x0},{x1},{x2},{x8},~{memory}"(i64 %fd, ptr %p, i64 %n, i64 64)
  %eintr = icmp eq i64 %r, -4
  br i1 %eintr, label %retry, label %check
retry:
  br label %loop
check:
  %pos = icmp sgt i64 %r, 0
  %lenok = icmp ule i64 %r, %n
  %good = and i1 %pos, %lenok
  br i1 %good, label %advance, label %fault
advance:
  %pnext = getelementptr i8, ptr %p, i64 %r
  %nnext = sub i64 %n, %r
  br label %loop
fault:
  call void asm sideeffect "svc #0", "{x0},{x8},~{memory}"(i64 74, i64 93)
  unreachable
ret:
  ret void
}
; Parse C-style optional leading whitespace and sign, then decimal digits.
; Reject malformed and magnitudes outside safe integers before overflow.
; INT64_MIN is the invalid sentinel and never a legal IRON value.
define internal i64 @parse_decimal(ptr %arg) {
entry:
  br label %space
space:
  %p = phi ptr [ %arg, %entry ], [ %pnext, %space_next ]
  %c = load i8, ptr %p
  %ws1 = icmp eq i8 %c, 32
  %ws2 = icmp uge i8 %c, 9
  %ws3 = icmp ule i8 %c, 13
  %ws4 = and i1 %ws2, %ws3
  %ws = or i1 %ws1, %ws4
  br i1 %ws, label %space_next, label %sign
space_next:
  %pnext = getelementptr i8, ptr %p, i64 1
  br label %space
sign:
  %minus = icmp eq i8 %c, 45
  %plus = icmp eq i8 %c, 43
  %signed = or i1 %minus, %plus
  %after = getelementptr i8, ptr %p, i64 1
  %start = select i1 %signed, ptr %after, ptr %p
  br label %digits
digits:
  %dptr = phi ptr [ %start, %sign ], [ %dnext, %accumulate ]
  %acc = phi i64 [ 0, %sign ], [ %total, %accumulate ]
  %seen = phi i1 [ false, %sign ], [ true, %accumulate ]
  %digit = load i8, ptr %dptr
  %end = icmp eq i8 %digit, 0
  br i1 %end, label %finish, label %validate
validate:
  %atleast = icmp uge i8 %digit, 48
  %atmost = icmp ule i8 %digit, 57
  %decimal = and i1 %atleast, %atmost
  br i1 %decimal, label %overflow, label %bad
overflow:
  %num8 = sub i8 %digit, 48
  %num = zext i8 %num8 to i64
  %above = icmp ugt i64 %acc, 900719925474099
  %boundary = icmp eq i64 %acc, 900719925474099
  %last = icmp ugt i64 %num, 1
  %boundbad = and i1 %boundary, %last
  %over = or i1 %above, %boundbad
  br i1 %over, label %bad, label %accumulate
accumulate:
  %ten = mul i64 %acc, 10
  %total = add i64 %ten, %num
  %dnext = getelementptr i8, ptr %dptr, i64 1
  br label %digits
finish:
  br i1 %seen, label %good, label %bad
good:
  %neg = sub i64 0, %acc
  %result = select i1 %minus, i64 %neg, i64 %acc
  ret i64 %result
bad:
  ret i64 -9223372036854775808
}
; Canonical signed decimal without libc; 32 bytes covers 64-bit integer plus sign.
define internal void @print_int(i64 %fd, i64 %value) {
entry:
  %buffer = alloca [32 x i8], align 8
  %end = getelementptr [32 x i8], ptr %buffer, i64 0, i64 32
  %negative = icmp slt i64 %value, 0
  %neg = sub i64 0, %value
  %magnitude = select i1 %negative, i64 %neg, i64 %value
  br label %loop
loop:
  %p = phi ptr [ %end, %entry ], [ %out, %loop ]
  %n = phi i64 [ %magnitude, %entry ], [ %quot, %loop ]
  %quot = udiv i64 %n, 10
  %rem = urem i64 %n, 10
  %char = add i64 %rem, 48
  %char8 = trunc i64 %char to i8
  %out = getelementptr i8, ptr %p, i64 -1
  store i8 %char8, ptr %out
  %done = icmp eq i64 %quot, 0
  br i1 %done, label %sign, label %loop
sign:
  br i1 %negative, label %minus, label %write
minus:
  %m = getelementptr i8, ptr %out, i64 -1
  store i8 45, ptr %m
  br label %write
write:
  %start = phi ptr [ %out, %sign ], [ %m, %minus ]
  %endaddr = ptrtoint ptr %end to i64
  %startaddr = ptrtoint ptr %start to i64
  %len = sub i64 %endaddr, %startaddr
  call void @write_all(i64 %fd, ptr %start, i64 %len)
  ret void
}
