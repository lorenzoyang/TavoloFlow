using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;

namespace TavoloFlow.Api.Tests;

// Collects every formatted log line, so tests can prove secrets never reach the logs.
public sealed class CapturedLogs : ILoggerProvider
{
    public ConcurrentQueue<(string Category, string Message)> Entries { get; } = new();

    public ILogger CreateLogger(string categoryName) => new Capture(categoryName, Entries);

    public void Dispose() { }

    private sealed class Capture(string category, ConcurrentQueue<(string, string)> entries)
        : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter
        ) => entries.Enqueue((category, formatter(state, exception)));
    }
}
