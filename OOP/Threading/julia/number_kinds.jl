#=
Kinds of numbers, Julia version.

Julia has no classes. Data lives in structs; behavior lives in functions
with many methods, and the method that runs is chosen from the types of ALL
the arguments (multiple dispatch). The type tree has these rules:

  * only ABSTRACT types can have subtypes; concrete structs are leaves
  * every type has exactly ONE supertype, so there's no multiple inheritance

                 Natural  (abstract)
                    |
             AbstractPrime  (abstract)
        /         |              |              \
  PrimeNumber  FibonacciPrime  MersennePrime  TwoSquaresPrime     (concrete structs)
                  + trait        + trait         + trait

The second category (Fibonacci, Mersenne, sum of two squares) can't be a second
parent, so it's attached as a TRAIT: a function from a type to a marker value,
which other methods dispatch on (the "Holy traits" pattern, named after Tim Holy).
Like a Java interface, a trait can be attached to any type, even after the type
was defined. Unlike a Java interface, it's resolved by the compiler, so it costs
nothing at runtime (see presentation_demo.jl).
=#
module NumberKinds

export Natural, AbstractPrime, PrimeNumber, FibonacciPrime, MersennePrime, TwoSquaresPrime,
       NotInCategory, value, totient, isprime, isfibonacci, ismersenne, twosquares,
       fib_index, next_fibonacci, exponent2, squares, perfect_number,
       Yes, No, fibonacci_trait, mersenne_trait, twosquares_trait

struct NotInCategory <: Exception
    n::Int
    category::String
end
Base.showerror(io::IO, e::NotInCategory) = print(io, e.n, " is not ", e.category)

# ---------------------------------------------------------------- rules --
# Plain functions: cheap yes/no tests usable without building anything.

function isprime(n::Integer)
    n < 2 && return false
    n < 4 && return true
    (n % 2 == 0 || n % 3 == 0) && return false
    d = 5                                   # primes > 3 are 6k - 1 or 6k + 1
    while d * d <= n
        (n % d == 0 || n % (d + 2) == 0) && return false
        d += 6
    end
    true
end

issquare(m::Integer) = m >= 0 && isqrt(m)^2 == m
isfibonacci(n::Integer) = n >= 1 && (issquare(5n^2 + 4) || issquare(5n^2 - 4))
ismersenne(n::Integer) = n >= 1 && ispow2(n + 1)

"Return (a, b) with a^2 + b^2 == n and 1 <= a <= b, or `nothing`."
function twosquares(n::Integer)
    for a in 1:isqrt(n ÷ 2)
        b = isqrt(n - a^2)
        a^2 + b^2 == n && return (a, b)
    end
    nothing
end

function fib_index_of(n::Integer)
    a, b, i = 0, 1, 0
    while a < n
        a, b, i = b, a + b, i + 1
    end
    i
end

# ---------------------------------------------------------------- types --

abstract type Natural end
abstract type AbstractPrime <: Natural end

# Each struct's inner constructor runs EVERY check itself -- like Java, and
# unlike Python, there are no parent constructors to chain through.

struct PrimeNumber <: AbstractPrime
    n::Int
    function PrimeNumber(n::Integer)
        isprime(n) || throw(NotInCategory(n, "prime"))
        new(n)
    end
end

struct FibonacciPrime <: AbstractPrime
    n::Int
    index::Int                  # n == F(index); a struct CAN store this (a Java interface can't)
    function FibonacciPrime(n::Integer)
        isprime(n) || throw(NotInCategory(n, "prime"))
        isfibonacci(n) || throw(NotInCategory(n, "a Fibonacci number"))
        new(n, fib_index_of(n))
    end
end

struct MersennePrime <: AbstractPrime
    n::Int
    function MersennePrime(n::Integer)
        isprime(n) || throw(NotInCategory(n, "prime"))
        ismersenne(n) || throw(NotInCategory(n, "a Mersenne number (2^k - 1)"))
        new(n)
    end
end

struct TwoSquaresPrime <: AbstractPrime
    n::Int
    a::Int
    b::Int
    function TwoSquaresPrime(n::Integer)
        isprime(n) || throw(NotInCategory(n, "prime"))
        pair = twosquares(n)
        pair === nothing && throw(NotInCategory(n, "a sum of two positive squares"))
        a, b = pair
        new(n, a, b)
    end
end

# ------------------------------------------------ shared by every prime --
# Written once against the abstract type: every AbstractPrime gets it.

value(x::Natural) = x.n
"phi(p) = p - 1. Correct only because every AbstractPrime constructor checked primality."
totient(p::AbstractPrime) = p.n - 1
Base.show(io::IO, x::Natural) = print(io, nameof(typeof(x)), "(", x.n, ")")

# --------------------------------------------------------------- traits --

struct Yes end
struct No end

fibonacci_trait(::Type{<:Natural}) = No()          # default: not a Fibonacci type...
fibonacci_trait(::Type{FibonacciPrime}) = Yes()    # ...except this one, opted in

mersenne_trait(::Type{<:Natural}) = No()
mersenne_trait(::Type{MersennePrime}) = Yes()

twosquares_trait(::Type{<:Natural}) = No()
twosquares_trait(::Type{TwoSquaresPrime}) = Yes()

# Each trait-based function has three methods: an entry point that looks up
# the trait, and one method for each answer.
fib_index(x::Natural) = fib_index(fibonacci_trait(typeof(x)), x)
fib_index(::Yes, x) = x.index
fib_index(::No, x) = throw(ArgumentError("$(nameof(typeof(x))) is not a Fibonacci type"))

next_fibonacci(x::Natural) = next_fibonacci(fibonacci_trait(typeof(x)), x)
function next_fibonacci(::Yes, x)
    a, b = 0, 1
    while a <= x.n
        a, b = b, a + b
    end
    a
end
next_fibonacci(::No, x) = throw(ArgumentError("$(nameof(typeof(x))) is not a Fibonacci type"))

"k such that n == 2^k - 1. (Named exponent2 because Base already has `exponent`.)"
exponent2(x::Natural) = exponent2(mersenne_trait(typeof(x)), x)
exponent2(::Yes, x) = trailing_ones(x.n)
exponent2(::No, x) = throw(ArgumentError("$(nameof(typeof(x))) is not a Mersenne type"))

squares(x::Natural) = squares(twosquares_trait(typeof(x)), x)
squares(::Yes, x) = (x.a, x.b)
squares(::No, x) = throw(ArgumentError("$(nameof(typeof(x))) is not a sum-of-two-squares type"))

"Euclid: if 2^p - 1 is prime, 2^(p-1) * (2^p - 1) is perfect. Needs primality AND the Mersenne trait."
perfect_number(p::MersennePrime) = 2^(exponent2(p) - 1) * p.n

end # module
