#=
Multithreaded search over 2..LIMIT, Julia version.

Run:   julia -t auto main.jl [limit]
       (-t sets the thread count; Julia starts with ONE thread unless you ask)

Two ways of splitting the work, as in the Python and Java versions:
  :chunks  one contiguous slice per task (unbalanced: big numbers cost more)
  :queue   many small blocks in a Channel; tasks take the next block when free
=#
include("number_kinds.jl")
using .NumberKinds
using Printf

"One task's private results."
mutable struct Found
    primes::Int
    fib::Vector{FibonacciPrime}
    mersenne::Vector{MersennePrime}
    twosq::Vector{TwoSquaresPrime}
end
Found() = Found(0, FibonacciPrime[], MersennePrime[], TwoSquaresPrime[])

function combine!(a::Found, b::Found)
    a.primes += b.primes
    append!(a.fib, b.fib)
    append!(a.mersenne, b.mersenne)
    append!(a.twosq, b.twosq)
    a
end

# Check with the cheap rule functions, then build. (The constructors re-check.
# Trying every constructor and catching the exception would be far slower:
# almost every attempt fails, and throwing is expensive in Julia.)
function scan!(f::Found, r)
    for n in r
        isprime(n) || continue
        f.primes += 1
        isfibonacci(n) && push!(f.fib, FibonacciPrime(n))
        ismersenne(n) && push!(f.mersenne, MersennePrime(n))
        twosquares(n) === nothing || push!(f.twosq, TwoSquaresPrime(n))
    end
    f
end

"Scan every range in `ranges` into a fresh Found; return it and the time spent."
function timed_scan(ranges)
    f = Found()
    busy = @elapsed for r in ranges
        scan!(f, r)
    end
    (f, busy)
end

function search(limit::Int, ntasks::Int, strategy::Symbol; block::Int = 10_000)
    t0 = time()
    if strategy === :chunks
        edges = [2 + (limit - 1) * i ÷ ntasks for i in 0:ntasks]
        tasks = [Threads.@spawn timed_scan((edges[i]:edges[i+1]-1,)) for i in 1:ntasks]
    else
        jobs = Channel{UnitRange{Int}}(Inf)     # thread-safe queue
        for lo in 2:block:limit
            put!(jobs, lo:min(lo + block - 1, limit))
        end
        close(jobs)                             # tasks' loops end when it's drained
        tasks = [Threads.@spawn timed_scan(jobs) for _ in 1:ntasks]
    end
    results = fetch.(tasks)                     # wait for every task
    total = Found()
    for (f, _) in results
        combine!(total, f)
    end
    (total, time() - t0, [busy for (_, busy) in results])
end

function show_hierarchy()
    println("=== One supertype each, plus traits ===")
    traitfns = (("Fibonacci", fibonacci_trait), ("Mersenne", mersenne_trait), ("TwoSquares", twosquares_trait))
    for T in (FibonacciPrime, MersennePrime, TwoSquaresPrime)
        chain = Any[T]
        while chain[end] !== Any
            push!(chain, supertype(chain[end]))
        end
        traits = [label for (label, tr) in traitfns if tr(T) isa Yes]
        println("  ", rpad(join(chain, " <: "), 52), "trait: ", join(traits, ", "))
    end
    println("  isconcretetype(PrimeNumber) = ", isconcretetype(PrimeNumber),
            "  -> it can't have subtypes, so the hybrids sit beside it, not under it")

    fp = FibonacciPrime(13)
    @printf("\n  FibonacciPrime(13): totient=%d (AbstractPrime method), fib_index=%d, next_fibonacci=%d (Fibonacci trait)\n",
            totient(fp), fib_index(fp), next_fibonacci(fp))
    mp = MersennePrime(31)
    @printf("  MersennePrime(31): exponent2=%d (Mersenne trait), perfect_number=%d\n",
            exponent2(mp), perfect_number(mp))
    println("  TwoSquaresPrime(13): squares = ", squares(TwoSquaresPrime(13)))

    println("\n  Either check can veto:")
    for (T, n) in ((FibonacciPrime, 21), (FibonacciPrime, 7), (MersennePrime, 15), (TwoSquaresPrime, 7))
        try
            T(n)
        catch e
            println("    $(nameof(T))($n) -> ", sprint(showerror, e))
        end
    end
    try
        fib_index(mp)
    catch e
        println("    fib_index(MersennePrime(31)) -> ", sprint(showerror, e))
    end
end

function show_results(f::Found, limit)
    sort!(f.fib, by = value)
    sort!(f.mersenne, by = value)
    sort!(f.twosq, by = value)
    @printf("\n=== Found up to %d: %d primes ===\n", limit, f.primes)
    println("  Fibonacci primes: ", join(["$(p.n) (F$(fib_index(p)))" for p in f.fib], ", "))
    println("  Mersenne primes:  ", join(["$(p.n) = 2^$(exponent2(p))-1" for p in f.mersenne], ", "))
    println("  -> perfect nums:  ", join(string.(perfect_number.(f.mersenne)), ", "))
    println("  Two-squares primes: ", length(f.twosq), ", e.g. ",
            join(["$(p.n)=$(p.a)^2+$(p.b)^2" for p in first(f.twosq, 6)], ", "))
    fermat = all(p -> p.n == 2 || p.n % 4 == 1, f.twosq)
    expected = 1 + count(isprime, 5:4:limit)               # +1 for the prime 2
    println("  Fermat's two-square theorem check: all are 2 or 1 mod 4: $fermat; ",
            "none missing: $(length(f.twosq) == expected)")
end

function main()
    limit = length(ARGS) >= 1 ? parse(Int, ARGS[1]) : 5_000_000
    nt = Threads.nthreads()

    show_hierarchy()

    # Warm-up: Julia compiles each method the first time it runs with new
    # argument types. Do that now so compile time isn't counted below.
    search(20_000, nt, :chunks)
    search(20_000, nt, :queue)

    found, t1, _ = search(limit, 1, :chunks)
    show_results(found, limit)

    nt == 1 && println("\n(Only 1 thread! Run with `julia -t auto main.jl` to see a speedup.)")
    @printf("\n=== Timing (Julia %s, %d threads) ===\n", VERSION, nt)
    @printf("  %-26s%7.3fs\n", "1 thread", t1)
    for strategy in (:chunks, :queue)
        f, t, busy = search(limit, nt, strategy)
        f.primes == found.primes || error("threads disagree")
        @printf("  %-26s%7.3fs   speedup %4.2fx   each task busy: %s\n", "$nt threads, $strategy",
                t, t1 / t, join([@sprintf("%.2fs", b) for b in busy], ", "))
    end
end

main()
