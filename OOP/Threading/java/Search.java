import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.LongAdder;

/**
 * Multithreaded search over 2..limit. Each task scans a range into its OWN
 * Found object and returns it; the main thread merges the results. Nothing
 * mutable is shared except two thread-safe tools, used on purpose:
 *   LongAdder          a counter many threads can bump without a lock
 *   ConcurrentHashMap  per-thread busy time, so we can see how balanced the work was
 */
public final class Search {
    private Search() {}

    /** One task's private results. */
    static final class Found {
        long primeCount = 0;
        final List<FibonacciPrime> fibonacci = new ArrayList<>();
        final List<MersennePrime> mersenne = new ArrayList<>();
        final List<TwoSquaresPrime> twoSquares = new ArrayList<>();

        void merge(Found o) {
            primeCount += o.primeCount;
            fibonacci.addAll(o.fibonacci);
            mersenne.addAll(o.mersenne);
            twoSquares.addAll(o.twoSquares);
        }
    }

    record Result(Found found, double seconds, Map<String, Double> busyByThread, long sharedCounter) {}

    /** Check with the cheap static rules, then build (the constructor re-validates).
     *  Trying every constructor and catching the exception would be much slower,
     *  because almost every attempt fails and exceptions are expensive. */
    static void scan(long lo, long hi, Found f) {
        for (long n = lo; n < hi; n++) {
            if (!Prime.test(n)) continue;
            f.primeCount++;
            if (Fibonacci.test(n)) f.fibonacci.add(new FibonacciPrime(n));
            if (Mersenne.test(n)) f.mersenne.add(new MersennePrime(n));
            if (SumOfTwoSquares.test(n)) f.twoSquares.add(new TwoSquaresPrime(n));
        }
    }

    /**
     * strategy "chunks": one contiguous slice per thread (unbalanced: big numbers cost more).
     * strategy "queue":  many small blocks submitted to the pool; its internal work
     *                    queue hands the next block to whichever thread is free (balanced).
     */
    static Result run(long limit, int threads, String strategy, long block) throws Exception {
        LongAdder primesSeen = new LongAdder();
        Map<String, Double> busy = new ConcurrentHashMap<>();
        List<long[]> ranges = new ArrayList<>();
        if (strategy.equals("chunks")) {
            for (int i = 0; i < threads; i++) {
                ranges.add(new long[] {2 + (limit - 1) * i / threads, 2 + (limit - 1) * (i + 1) / threads});
            }
        } else {
            for (long lo = 2; lo <= limit; lo += block) ranges.add(new long[] {lo, Math.min(lo + block, limit + 1)});
        }

        ExecutorService pool = Executors.newFixedThreadPool(threads);
        try {
            long start = System.nanoTime();
            List<Future<Found>> futures = new ArrayList<>();
            for (long[] r : ranges) {
                futures.add(pool.submit(() -> {
                    long t0 = System.nanoTime();
                    Found f = new Found();
                    scan(r[0], r[1], f);
                    primesSeen.add(f.primeCount);
                    busy.merge(Thread.currentThread().getName(), (System.nanoTime() - t0) / 1e9, Double::sum);
                    return f;
                }));
            }
            Found total = new Found();
            for (Future<Found> fu : futures) total.merge(fu.get());   // get() waits for that task
            double seconds = (System.nanoTime() - start) / 1e9;
            return new Result(total, seconds, busy, primesSeen.sum());
        } finally {
            pool.shutdown();
        }
    }
}
