using System.Reflection;

// Only service boundaries are faked; the plugin compiles and runs against real Jellyfin types.
public class ServiceProxy : DispatchProxy
{
    public object Target = null!;
    public object? ConfigurationManager => Target.GetType().GetProperty("ConfigurationManager")?.GetValue(Target);
    public static T Create<T>(object target) where T : class
    {
        var proxy = DispatchProxy.Create<T, ServiceProxy>();
        ((ServiceProxy)(object)proxy).Target = target;
        return proxy;
    }
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        args ??= Array.Empty<object?>();
        var candidate = Target.GetType().GetMethods().FirstOrDefault(m => m.Name == method!.Name && m.GetParameters().Length == args.Length && m.GetParameters().Select((p, i) => args[i] is null || p.ParameterType.IsInstanceOfType(args[i])).All(x => x));
        object? result = null;
        try { if (candidate is not null) result = candidate.Invoke(Target, args); }
        catch (TargetInvocationException ex) { System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(ex.InnerException!).Throw(); }
        var type = method!.ReturnType;
        if (result is not null && type.IsInterface && !type.IsInstanceOfType(result))
            return typeof(ServiceProxy).GetMethod(nameof(Create))!.MakeGenericMethod(type).Invoke(null, new[] { result });
        if (result is not null || type == typeof(void)) return result;
        if (type == typeof(Task)) return Task.CompletedTask;
        return type.IsValueType ? Activator.CreateInstance(type) : null;
    }
}
