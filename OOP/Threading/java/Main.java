import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * Build & run (from java/):   javac -d out *.java && java -cp out Main [limit] [threads]
 */
public class Main {
    public static void main(String[] args) throws Exception {
        long limit = args.length > 0 ? Long.parseLong(args[0]) : 5_000_000L;
        int threads = args.length > 1 ? Integer.parseInt(args[1]) : Runtime.getRuntime().availableProcessors();

        showHierarchy();

        Search.run(Math.min(limit, 500_000), threads, "queue", 10_000);    // JIT warm-up, not timed

        Search.Result one = Search.run(limit, 1, "chunks", 0);
        showResults(one.found(), limit);

        System.out.printf("=== Timing (Java %s) ===%n", System.getProperty("java.version"));
        System.out.printf("  %-26s%7.3fs%n", "1 thread", one.seconds());
        for (String strategy : new String[] {"chunks", "queue"}) {
            Search.Result r = Search.run(limit, threads, strategy, 10_000);
            if (r.found().primeCount != one.found().primeCount || r.sharedCounter() != r.found().primeCount) {
                throw new AssertionError("threads disagree");
            }
            String per = r.busyByThread().values().stream().sorted()
                    .map(b -> String.format("%.2fs", b)).collect(Collectors.joining(", "));
            System.out.printf("  %-26s%7.3fs   speedup %4.2fx   each thread busy: %s%n",
                    threads + " threads, " + strategy, r.seconds(), one.seconds() / r.seconds(), per);
        }
    }

    static void showHierarchy() {
        System.out.println("=== One parent class + interfaces ===");
        for (Class<?> c : new Class<?>[] {FibonacciPrime.class, MersennePrime.class, TwoSquaresPrime.class}) {
            StringBuilder chain = new StringBuilder();
            for (Class<?> k = c.getSuperclass(); k != Object.class; k = k.getSuperclass()) {
                chain.append(chain.length() > 0 ? " -> " : "").append(k.getSimpleName());
            }
            System.out.printf("  %-16s extends: %-22s implements: %s%n", c.getSimpleName(), chain, interfacesOf(c));
        }
        FibonacciPrime fp = new FibonacciPrime(13);
        System.out.printf("%n  FibonacciPrime(13): totient()=%d (default in Prime), index()=%d, "
                + "nextFibonacci()=%d (defaults in Fibonacci)%n", fp.totient(), fp.index(), fp.nextFibonacci());
        MersennePrime mp = new MersennePrime(31);
        System.out.printf("  MersennePrime(31): exponent()=%d (default in Mersenne), perfectNumber()=%d (its own)%n",
                mp.exponent(), mp.perfectNumber());
        System.out.println("  TwoSquaresPrime(13): " + new TwoSquaresPrime(13));
        System.out.println("\n  Either check can veto:");
        tryBuild("FibonacciPrime(21)", () -> new FibonacciPrime(21));
        tryBuild("FibonacciPrime(7)", () -> new FibonacciPrime(7));
        tryBuild("MersennePrime(15)", () -> new MersennePrime(15));
        tryBuild("TwoSquaresPrime(7)", () -> new TwoSquaresPrime(7));
        System.out.println();
    }

    static void tryBuild(String label, Runnable build) {
        try {
            build.run();
        } catch (NotInCategoryException e) {
            System.out.println("    " + label + " -> NotInCategoryException: " + e.getMessage());
        }
    }

    static void showResults(Search.Found f, long limit) {
        f.fibonacci.sort(Comparator.comparingLong(Natural::value));
        f.mersenne.sort(Comparator.comparingLong(Natural::value));
        f.twoSquares.sort(Comparator.comparingLong(Natural::value));
        System.out.printf("=== Found up to %,d: %,d primes ===%n", limit, f.primeCount);
        System.out.println("  Fibonacci primes: " + f.fibonacci.stream()
                .map(p -> p.value() + " (F" + p.index() + ")").collect(Collectors.joining(", ")));
        System.out.println("  Mersenne primes:  " + f.mersenne.stream()
                .map(p -> p.value() + " = 2^" + p.exponent() + "-1").collect(Collectors.joining(", ")));
        System.out.println("  -> perfect nums:  " + f.mersenne.stream()
                .map(p -> String.format("%,d", p.perfectNumber())).collect(Collectors.joining(", ")));
        System.out.printf("  Two-squares primes: %,d, e.g. %s%n", f.twoSquares.size(),
                f.twoSquares.stream().limit(6).map(Object::toString).collect(Collectors.joining(", ")));
        boolean fermat = f.twoSquares.stream().allMatch(p -> p.value() == 2 || p.value() % 4 == 1);
        long expected = 1;                                   // the prime 2
        for (long n = 5; n <= limit; n += 4) if (Prime.test(n)) expected++;
        System.out.printf("  Fermat's two-square theorem check: all are 2 or 1 mod 4: %b; none missing: %b%n%n",
                fermat, f.twoSquares.size() == expected);
    }

    static String interfacesOf(Class<?> c) {
        Set<String> out = new LinkedHashSet<>();
        for (; c != null; c = c.getSuperclass()) for (Class<?> i : c.getInterfaces()) out.add(i.getSimpleName());
        return String.join(", ", out);
    }
}
