#=
For the Julia compiler presentation: what the compiler does with this code.

Run:   julia presentation_demo.jl

Each section prints what the compiler produced at one stage, so you can show
it on a slide. The comments say what to look for.
=#
include("number_kinds.jl")
using .NumberKinds
using InteractiveUtils      # code_llvm / code_native live here

section(title) = println("\n", "="^70, "\n", title, "\n", "="^70)

# ---------------------------------------------------------------------------
section("1. Compile on first call (the \"time to first plot\" cost)")
# Julia compiles a method the first time it's called with a new combination
# of argument types. The first call pays for compiling; later calls don't.
t_first  = @elapsed fib_index(FibonacciPrime(13))
t_second = @elapsed fib_index(FibonacciPrime(89))
println("first call:  ", round(t_first * 1e3, digits = 3), " ms   (includes compiling)")
println("second call: ", round(t_second * 1e3, digits = 3), " ms")

# ---------------------------------------------------------------------------
section("2. Multiple dispatch: one function name, several methods")
# fib_index has three methods: the entry point and one per trait answer.
display(methods(fib_index))
println()

# ---------------------------------------------------------------------------
section("3. The trait lookup is compiled away")
# fib_index(x) calls fibonacci_trait(typeof(x)) and dispatches on the result.
# But typeof(x) is known at compile time, so the compiler runs the trait lookup
# itself. LOOK FOR: the optimized code for FibonacciPrime is just reading the
# `index` field -- no call to fibonacci_trait, no branch.
println("fib_index(::FibonacciPrime):")
display(first(code_typed(fib_index, (FibonacciPrime,))))
println()
# LOOK FOR: for MersennePrime the whole function becomes "throw an error",
# and the return type is Union{} -- the compiler proved it can never return.
println("\nfib_index(::MersennePrime):")
display(first(code_typed(fib_index, (MersennePrime,))))
println()

# ---------------------------------------------------------------------------
section("4. Type inference: the compiler knows the result type in advance")
for T in (FibonacciPrime, MersennePrime, TwoSquaresPrime, PrimeNumber)
    println(rpad("fib_index(::$T)", 32), " returns ", only(Base.return_types(fib_index, (T,))))
end
# Union{} means "never returns normally". This is how Julia gets C-like speed
# from code that looks dynamic: with the types known, the generic code is
# specialized into straight-line machine code.

# ---------------------------------------------------------------------------
section("5. Down to LLVM IR: totient(p) = p.n - 1")
# One generic method, written for AbstractPrime. For each concrete type the
# compiler emits its own specialized version. LOOK FOR: a single `sub` (or
# `add ... -1`) instruction on an i64 -- that's the whole function.
code_llvm(stdout, totient, (FibonacciPrime,); debuginfo = :none)

# ---------------------------------------------------------------------------
section("6. And native machine code for the same function")
code_native(stdout, totient, (FibonacciPrime,); debuginfo = :none)
