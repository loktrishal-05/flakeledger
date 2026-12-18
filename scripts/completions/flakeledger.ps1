Register-ArgumentCompleter -Native -CommandName flakeledger -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)

    $choices = '--help --version --model --agent --theme --motion --plain --no-color --cwd'
    $commandName = ''
    $pending = ''
    foreach ($element in $commandAst.CommandElements | Select-Object -Skip 1) {
        if ($element.Extent.EndOffset -ge $cursorPosition) { break }
        $word = $element.Extent.Text
        if ($pending) {
            $pending = ''
        } elseif ($word -in ('--model --agent --theme --motion --cwd --approve --file --session --run-dir --repo --minutes --max-seed' -split ' ')) {
            $pending = $word
        } elseif (!$word.StartsWith('-')) {
            if (!$commandName) { $commandName = $word }
            elseif ($commandName -in 'sessions','mcp','completion') { $commandName = 'done' }
        }
    }
    switch ($commandName) {
        '' { $choices += ' exec watch sessions models config mcp stats run resume doctor verify-run report redteam completion' }
        sessions { $choices += ' list show export import delete verify' }
        mcp { $choices += ' list test' }
        completion { $choices += ' bash zsh fish powershell' }
        exec { $choices += ' --json --approve --file --session --continue' }
        { $_ -in 'run','resume' } { $choices += ' --run-dir --repo --minutes --publish --max-seed' }
    }
    if ($pending -in '--file','--run-dir','--cwd','--repo') {
        return [System.Management.Automation.CompletionCompleters]::CompleteFilename($wordToComplete)
    }
    if ($pending) {
        switch ($pending) {
            '--motion' { $choices = 'auto full reduced off' }
            '--approve' { $choices = 'never edits all' }
            default { return }
        }
    }
    foreach ($choice in $choices.Split(' ')) {
        if ($choice.StartsWith($wordToComplete, [StringComparison]::OrdinalIgnoreCase)) {
            [System.Management.Automation.CompletionResult]::new($choice)
        }
    }
}
